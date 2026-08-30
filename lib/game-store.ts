// Server-side store for Player 1's reveal data (move + salt), keyed by the game
// contract address. This replaces the previous localStorage approach so a game
// can be revealed from just its contract address.
//
// File-based (`.data/games.json`): reliable for local dev and any single
// long-running Node process. On ephemeral serverless the file does not persist
// between invocations — swap for Vercel KV / Upstash Redis in production. The
// interface is intentionally tiny to make that swap trivial.

import { promises as fs } from 'fs';
import path from 'path';

export type StoredGame = {
	move: number; // 1..5
	salt: string; // uint256 as a decimal string
	commitment: string; // keccak256(move, salt)
	createdAt: number;
};

const DATA_DIR = path.join(process.cwd(), '.data');
const FILE = path.join(DATA_DIR, 'games.json');

async function readAll(): Promise<Record<string, StoredGame>> {
	try {
		const raw = await fs.readFile(FILE, 'utf8');
		const parsed = JSON.parse(raw);
		return parsed && typeof parsed === 'object' ? parsed : {};
	} catch {
		return {};
	}
}

async function writeAll(map: Record<string, StoredGame>): Promise<void> {
	await fs.mkdir(DATA_DIR, { recursive: true });
	await fs.writeFile(FILE, JSON.stringify(map, null, 2), 'utf8');
}

export async function saveGame(
	address: string,
	game: StoredGame
): Promise<void> {
	const map = await readAll();
	map[address.toLowerCase()] = game;
	await writeAll(map);
}

export async function getGame(address: string): Promise<StoredGame | null> {
	const map = await readAll();
	return map[address.toLowerCase()] ?? null;
}
