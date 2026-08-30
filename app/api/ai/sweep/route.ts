// Timeout defense for the AI opponent.
//
// After the agent plays (c2 != Null), Player 1 is supposed to reveal via
// solve(). If they never do, the agent can call j1Timeout() once
// now > lastAction + TIMEOUT to send the whole pot (2 * stake) to j2 (itself).
// j1Timeout() has no msg.sender restriction and always pays j2, so any caller
// safely returns the funds to the agent.
//
// This endpoint scans every game the agent has joined and claims the ones that
// have timed out. Trigger it from a scheduler (cron, external ping) for hands-off
// defense; it is also safe to call manually. Both GET and POST run the sweep.

import { NextResponse } from 'next/server';
import { type Address } from 'viem';
import { RPSabi } from '@/constants/abi';
import {
	errorMessage,
	getPublicClient,
	getWalletClient,
} from '@/lib/ai-agent';
import { listActiveGames, removeActiveGame } from '@/lib/agent-store';

export const maxDuration = 60;

type SweepEntry = {
	address: string;
	action:
		| 'resolved'
		| 'waiting-for-agent-play'
		| 'not-yet'
		| 'claimed'
		| 'error';
	secondsLeft?: number;
	txHash?: string;
	error?: string;
};

async function run() {
	const games = await listActiveGames();
	const publicClient = getPublicClient();
	const walletClient = getWalletClient();
	const now = BigInt(Math.floor(Date.now() / 1000));
	const results: SweepEntry[] = [];

	for (const address of games) {
		const rps = { address: address as Address, abi: RPSabi } as const;
		try {
			const [stakeData, c2Data, lastActionData, timeoutData] =
				await Promise.all([
					publicClient.readContract({ ...rps, functionName: 'stake' }),
					publicClient.readContract({ ...rps, functionName: 'c2' }),
					publicClient.readContract({ ...rps, functionName: 'lastAction' }),
					publicClient.readContract({ ...rps, functionName: 'TIMEOUT' }),
				]);

			const stake = stakeData as bigint;
			const c2 = Number(c2Data);

			// stake == 0 means the game was solved/paid out already.
			if (stake === BigInt(0)) {
				await removeActiveGame(address);
				results.push({ address, action: 'resolved' });
				continue;
			}
			// Agent hasn't actually played here; nothing to defend yet.
			if (c2 === 0) {
				results.push({ address, action: 'waiting-for-agent-play' });
				continue;
			}

			const deadline = (lastActionData as bigint) + (timeoutData as bigint);
			if (now < deadline) {
				results.push({
					address,
					action: 'not-yet',
					secondsLeft: Number(deadline - now),
				});
				continue;
			}

			// Player 1 timed out — reclaim the pot for the agent.
			const txHash = await walletClient.writeContract({
				...rps,
				functionName: 'j1Timeout',
			});
			await publicClient.waitForTransactionReceipt({ hash: txHash });
			await removeActiveGame(address);
			results.push({ address, action: 'claimed', txHash });
		} catch (err) {
			results.push({ address, action: 'error', error: errorMessage(err) });
		}
	}

	return NextResponse.json({ ok: true, scanned: games.length, results });
}

export async function GET() {
	return run();
}

export async function POST() {
	return run();
}
