// Lightweight persistence for games the AI agent has joined, so a later sweep
// can reclaim the pot via j1Timeout() if Player 1 never reveals.
//
// This is a file-based store (`.data/agent-games.json`). It is reliable for
// local dev and any single long-running Node process. On ephemeral serverless
// (e.g. Vercel) the file does not persist between invocations — swap the three
// functions below for Vercel KV / Upstash Redis in production. The interface is
// intentionally tiny to make that swap trivial.

import { promises as fs } from 'fs';
import path from 'path';

const DATA_DIR = path.join(process.cwd(), '.data');
const FILE = path.join(DATA_DIR, 'agent-games.json');

async function read(): Promise<string[]> {
	try {
		const raw = await fs.readFile(FILE, 'utf8');
		const parsed = JSON.parse(raw);
		return Array.isArray(parsed) ? parsed : [];
	} catch {
		// Missing file / bad JSON -> treat as empty.
		return [];
	}
}

async function write(list: string[]): Promise<void> {
	await fs.mkdir(DATA_DIR, { recursive: true });
	await fs.writeFile(FILE, JSON.stringify(list, null, 2), 'utf8');
}

export async function addActiveGame(address: string): Promise<void> {
	const a = address.toLowerCase();
	const list = await read();
	if (!list.includes(a)) {
		list.push(a);
		await write(list);
	}
}

export async function listActiveGames(): Promise<string[]> {
	return read();
}

export async function removeActiveGame(address: string): Promise<void> {
	const a = address.toLowerCase();
	const list = await read();
	const next = list.filter((x) => x !== a);
	if (next.length !== list.length) {
		await write(next);
	}
}
