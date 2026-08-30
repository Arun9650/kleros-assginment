// Store / retrieve Player 1's reveal data (move + salt) by game contract address.
//
//   POST { contractAddress, move, salt, commitment }
//        -> saves the preimage after the game is created. The commitment is
//           re-derived server-side and must match, so garbage can't be stored.
//
//   GET  ?address=0x...
//        -> returns { move, salt } so the creator can reveal from just the
//           address. Guarded: the preimage is only released once the opponent
//           has played (c2 != Null), so an opponent can't read Player 1's move
//           before committing their own.

import { NextResponse } from 'next/server';
import { encodePacked, isAddress, keccak256, type Address } from 'viem';
import { RPSabi } from '@/constants/abi';
import { errorMessage, getPublicClient } from '@/lib/ai-agent';
import { getGame, saveGame } from '@/lib/game-store';

export const maxDuration = 30;

function fail(error: string, status = 400) {
	return NextResponse.json({ ok: false, error }, { status });
}

export async function POST(request: Request) {
	let body: {
		contractAddress?: string;
		move?: number;
		salt?: string;
		commitment?: string;
	};
	try {
		body = await request.json();
	} catch {
		return fail('Invalid JSON body.');
	}

	const { contractAddress, move, salt, commitment } = body;
	if (!contractAddress || !isAddress(contractAddress)) {
		return fail('A valid contractAddress is required.');
	}
	if (typeof move !== 'number' || move < 1 || move > 5) {
		return fail('move must be a number in 1..5.');
	}
	if (!salt || typeof salt !== 'string') {
		return fail('salt is required.');
	}
	if (!commitment || typeof commitment !== 'string') {
		return fail('commitment is required.');
	}

	// Re-derive keccak256(uint8 move, uint256 salt) and require it to match the
	// commitment, so we never store data that would fail to reveal.
	let saltBig: bigint;
	try {
		saltBig = BigInt(salt);
	} catch {
		return fail('salt must be a numeric string.');
	}
	const computed = keccak256(encodePacked(['uint8', 'uint256'], [move, saltBig]));
	if (computed.toLowerCase() !== commitment.toLowerCase()) {
		return fail('commitment does not match move + salt.');
	}

	await saveGame(contractAddress, {
		move,
		salt,
		commitment,
		createdAt: Date.now(),
	});
	return NextResponse.json({ ok: true });
}

export async function GET(request: Request) {
	const { searchParams } = new URL(request.url);
	const address = searchParams.get('address');
	if (!address || !isAddress(address)) {
		return fail('A valid ?address= query param is required.');
	}

	const game = await getGame(address);
	if (!game) {
		return fail(
			'No stored reveal data for this game. It can only be revealed from the deployment that created it.',
			404
		);
	}

	// Only release the preimage once the opponent has committed their move.
	try {
		const c2 = await getPublicClient().readContract({
			address: address as Address,
			abi: RPSabi,
			functionName: 'c2',
		});
		if (Number(c2) === 0) {
			return fail(
				'Opponent has not played yet; reveal data is locked until they do.',
				409
			);
		}
	} catch (err) {
		return fail(`Failed to read game state: ${errorMessage(err)}`, 502);
	}

	return NextResponse.json({
		ok: true,
		move: game.move,
		salt: game.salt,
		commitment: game.commitment,
	});
}
