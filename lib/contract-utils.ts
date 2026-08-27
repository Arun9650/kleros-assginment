// Move mappings
export const MOVES = {
	ROCK: 1,
	PAPER: 2,
	SCISSORS: 3,
	SPOCK: 4,
	LIZARD: 5,
};

export const MOVE_NAMES: Record<number, string> = {
	1: 'ROCK',
	2: 'PAPER',
	3: 'SCISSORS',
	4: 'SPOCK',
	5: 'LIZARD',
};

export const MOVE_EMOJIS: Record<number, string> = {
	1: '🪨',
	2: '📄',
	3: '✂️',
	4: '🖖',
	5: '🦎',
};

// Format address for display
export function formatAddress(address: string): string {
	return `${address.slice(0, 6)}...${address.slice(-4)}`;
}

// Retrieve game data (move + salt) saved at create time, keyed by contract address
export function getGameDataByAddress(contractAddress: string): {
	contractAddress: string;
	move: number;
	salt: string;
	opponent: string;
	stake: string;
	createdAt: string;
} | null {
	const data = localStorage.getItem(`game_${contractAddress}`);
	return data ? JSON.parse(data) : null;
}
