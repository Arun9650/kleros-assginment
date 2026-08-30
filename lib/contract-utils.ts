import { encodePacked, keccak256 } from 'viem';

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

// Recover the committed move from just the salt: the move space is tiny (1..5),
// so we try each and return the one whose keccak256(move, salt) matches the
// on-chain commitment (c1Hash). No need to store/select the move separately.
// Returns null if no move matches (wrong salt for this game).
export function deriveMoveFromSalt(
	salt: bigint,
	c1Hash: string
): number | null {
	for (let move = 1; move <= 5; move++) {
		const hash = keccak256(encodePacked(['uint8', 'uint256'], [move, salt]));
		if (hash.toLowerCase() === c1Hash.toLowerCase()) return move;
	}
	return null;
}
