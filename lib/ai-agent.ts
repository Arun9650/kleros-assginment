// Server-only helpers for the autonomous AI opponent.
//
// The agent plays the role of Player 2 (j2) in an RPS game: it watches for a
// game addressed to its wallet, stakes a matching amount with a move, and later
// reclaims the pot via j1Timeout() if Player 1 never reveals.
//
// Because Player 1's move is committed as a hash (keccak256(move, salt)) and is
// never visible before the agent must move, a uniformly random move is
// game-theoretically optimal — there is nothing smarter to do. The "AI" here is
// the autonomous wallet + staking + timeout defense, not the move choice.
//
// Requires two server-side env vars:
//   AI_AGENT_PRIVATE_KEY  – funded Sepolia wallet the agent signs with (secret)
//   SEPOLIA_RPC_URL       – optional; falls back to a public endpoint

import {
	createPublicClient,
	createWalletClient,
	http,
	type Address,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { sepolia } from 'viem/chains';

const RPC_URL =
	process.env.SEPOLIA_RPC_URL || 'https://ethereum-sepolia-rpc.publicnode.com';

function getPrivateKey(): `0x${string}` {
	const key = process.env.AI_AGENT_PRIVATE_KEY;
	if (!key) {
		throw new Error('AI_AGENT_PRIVATE_KEY is not configured on the server.');
	}
	return (key.startsWith('0x') ? key : `0x${key}`) as `0x${string}`;
}

export function getAgentAccount() {
	return privateKeyToAccount(getPrivateKey());
}

export function getAgentAddress(): Address {
	return getAgentAccount().address;
}

export function getPublicClient() {
	return createPublicClient({ chain: sepolia, transport: http(RPC_URL) });
}

export function getWalletClient() {
	return createWalletClient({
		account: getAgentAccount(),
		chain: sepolia,
		transport: http(RPC_URL),
	});
}

// Moves are 1..5 (Rock, Paper, Scissors, Spock, Lizard); 0 is Move.Null.
export function pickRandomMove(): number {
	return Math.floor(Math.random() * 5) + 1;
}

// Normalize any thrown value into a readable message.
export function errorMessage(err: unknown): string {
	return err instanceof Error ? err.message : String(err);
}
