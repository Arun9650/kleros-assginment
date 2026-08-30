// The AI opponent's "join a game" endpoint.
//
//   GET  -> { ok, address }          the agent's wallet address (for the UI to
//                                     prefill the opponent field)
//   POST { contractAddress } -> the agent verifies it is the designated j2,
//                               matches the stake, and plays a random move.
//
// Security: the agent only ever joins a game whose on-chain j2 equals its own
// address, so an attacker cannot make it stake into an arbitrary contract.

import { NextResponse } from 'next/server';
import { isAddress, parseEther, type Address } from 'viem';
import { RPSabi } from '@/constants/abi';
import {
	errorMessage,
	getAgentAddress,
	getPublicClient,
	getWalletClient,
	pickRandomMove,
} from '@/lib/ai-agent';
import { addActiveGame } from '@/lib/agent-store';

// Staking + confirmation can take a while; allow the platform max.
export const maxDuration = 60;

// Keep a little ETH in reserve for the play() gas on top of the stake.
const GAS_RESERVE = parseEther('0.001');

function fail(error: string, status = 400) {
	return NextResponse.json({ ok: false, error }, { status });
}

export async function GET() {
	try {
		return NextResponse.json({ ok: true, address: getAgentAddress() });
	} catch (err) {
		return fail(errorMessage(err), 500);
	}
}

export async function POST(request: Request) {
	let body: { contractAddress?: string };
	try {
		body = await request.json();
	} catch {
		return fail('Invalid JSON body.');
	}

	const contractAddress = body.contractAddress;
	if (!contractAddress || !isAddress(contractAddress)) {
		return fail('A valid contractAddress is required.');
	}

	let agent: Address;
	try {
		agent = getAgentAddress();
	} catch (err) {
		return fail(errorMessage(err), 500);
	}

	const publicClient = getPublicClient();
	const rps = { address: contractAddress as Address, abi: RPSabi } as const;

	// Read the game state the agent needs to make a safe decision.
	let j2: string;
	let stake: bigint;
	let c2: number;
	try {
		const [j2Data, stakeData, c2Data] = await Promise.all([
			publicClient.readContract({ ...rps, functionName: 'j2' }),
			publicClient.readContract({ ...rps, functionName: 'stake' }),
			publicClient.readContract({ ...rps, functionName: 'c2' }),
		]);
		j2 = j2Data as string;
		stake = stakeData as bigint;
		c2 = Number(c2Data);
	} catch (err) {
		return fail(`Failed to read game contract: ${errorMessage(err)}`, 502);
	}

	// The agent must be the designated opponent, or play() will revert anyway.
	if (j2.toLowerCase() !== agent.toLowerCase()) {
		return fail('This game is not addressed to the AI agent.');
	}
	if (c2 !== 0) {
		return fail('The AI agent has already played this game.');
	}
	if (stake <= BigInt(0)) {
		return fail('Game has no stake or is already resolved.');
	}

	// Make sure the agent can cover the stake plus gas.
	const balance = await publicClient.getBalance({ address: agent });
	if (balance < stake + GAS_RESERVE) {
		return fail(
			'AI agent has insufficient Sepolia funds to match the stake.',
			402
		);
	}

	const move = pickRandomMove();
	const walletClient = getWalletClient();

	let txHash: `0x${string}`;
	try {
		txHash = await walletClient.writeContract({
			...rps,
			functionName: 'play',
			args: [move],
			value: stake,
		});
	} catch (err) {
		return fail(`AI failed to join the game: ${errorMessage(err)}`, 502);
	}

	// Remember the game so a later sweep can reclaim the pot on Player 1 timeout.
	await addActiveGame(contractAddress);

	// Best-effort wait for confirmation; return the hash regardless.
	try {
		await publicClient.waitForTransactionReceipt({ hash: txHash });
	} catch {
		// Confirmation is slow/unavailable; the tx is already broadcast.
	}

	return NextResponse.json({ ok: true, txHash, move });
}
