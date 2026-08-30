'use client';

import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { config } from '@/config';
import { RPSabi } from '@/constants/abi';
import {
	MOVE_EMOJIS,
	MOVE_NAMES,
	deriveMoveFromSalt,
} from '@/lib/contract-utils';
import { calculateResult, getMoveDescription } from '@/lib/game-logic';
import { useEffect, useState } from 'react';
import { formatEther, isAddress } from 'viem';
import {
	useAccount,
	useReadContract,
	useWaitForTransactionReceipt,
	useWriteContract,
} from 'wagmi';
import { simulateContract } from 'wagmi/actions';

interface RevealResult {
	contractAddress: string;
	yourMove: number;
	opponentMove: number;
	result: 'win' | 'loss' | 'draw';
	stake: string;
}

export function PlayMoveForm() {
	const { address } = useAccount();
	const [contractAddress, setContractAddress] = useState('');
	const [revealed, setRevealed] = useState<RevealResult | null>(null);
	const [error, setError] = useState<string | null>(null);

	// Contract read hooks
	const { data: j1Data } = useReadContract({
		address: contractAddress as `0x${string}`,
		abi: RPSabi,
		functionName: 'j1',
		query: { enabled: !!contractAddress && isAddress(contractAddress) },
	});

	const { data: j2Data } = useReadContract({
		address: contractAddress as `0x${string}`,
		abi: RPSabi,
		functionName: 'j2',
		query: { enabled: !!contractAddress && isAddress(contractAddress) },
	});

	const { data: c2Data } = useReadContract({
		address: contractAddress as `0x${string}`,
		abi: RPSabi,
		functionName: 'c2',
		query: { enabled: !!contractAddress && isAddress(contractAddress) },
	});

	const { data: stakeData } = useReadContract({
		address: contractAddress as `0x${string}`,
		abi: RPSabi,
		functionName: 'stake',
		query: { enabled: !!contractAddress && isAddress(contractAddress) },
	});

	const { data: c1HashData } = useReadContract({
		address: contractAddress as `0x${string}`,
		abi: RPSabi,
		functionName: 'c1Hash',
		query: { enabled: !!contractAddress && isAddress(contractAddress) },
	});

	// Contract write hooks
	const {
		writeContract,
		data: hash,
		isPending: isWritePending,
	} = useWriteContract();

	const { isLoading: isConfirming, isSuccess: isConfirmed } =
		useWaitForTransactionReceipt({
			hash,
		});

	const isLoading = isWritePending || isConfirming;

	const handleRevealMove = async () => {
		setError(null);

		if (!contractAddress || contractAddress.trim().length === 0) {
			setError('Please enter a contract address');
			return;
		}

		if (!isAddress(contractAddress)) {
			setError('Invalid contract address');
			return;
		}

		if (!address) {
			setError('Please connect your wallet');
			return;
		}

		if (!j1Data || !j2Data || !stakeData) {
			setError('Failed to read contract data. Please try again.');
			return;
		}

		// Check if we are player 1 (the one who created the game)
		if ((j1Data as string).toLowerCase() !== address.toLowerCase()) {
			setError('Only the game creator (Player 1) can reveal their move');
			return;
		}

		// Check if player 2 has already played (c2 is a bigint from viem)
		if (Number(c2Data) === 0) {
			setError("Player 2 hasn't played yet");
			return;
		}

		if (!c1HashData) {
			setError('Failed to read the commitment hash. Please try again.');
			return;
		}

		try {
			// We only need the salt — the move is recovered by matching the
			// on-chain commitment hash. Look up the salt from the server, then fall
			// back to legacy localStorage for games created before server storage.
			let salt: string | null = null;
			try {
				const res = await fetch(`/api/game?address=${contractAddress}`);
				const gameData = await res.json().catch(() => ({ ok: false }));
				if (gameData.ok && typeof gameData.salt === 'string') {
					salt = gameData.salt;
				}
			} catch {
				// Server unavailable — fall through to the localStorage fallback.
			}
			if (!salt) {
				const legacy = localStorage.getItem(`game_${contractAddress}`);
				if (legacy) {
					try {
						const parsed = JSON.parse(legacy);
						if (parsed && typeof parsed.salt === 'string') salt = parsed.salt;
					} catch {
						// ignore malformed legacy entry
					}
				}
			}

			if (!salt) {
				setError(
					'Salt not found for this game. It can only be revealed from the browser/deployment that created it.'
				);
				return;
			}

			let saltBigInt: bigint;
			try {
				saltBigInt = BigInt(salt);
			} catch {
				setError('Invalid salt format in game data');
				return;
			}

			// Recover the committed move by matching the on-chain commitment hash.
			const yourMove = deriveMoveFromSalt(saltBigInt, c1HashData as string);
			if (yourMove === null) {
				setError(
					'Your salt does not match this game’s commitment. It may be the wrong salt for this contract.'
				);
				return;
			}

			// Simulate the reveal first so we catch a wrong move/salt before spending gas
			try {
				await simulateContract(config, {
					address: contractAddress as `0x${string}`,
					abi: RPSabi,
					functionName: 'solve',
					args: [yourMove, saltBigInt],
					account: address,
				});
			} catch (simulationError) {
				console.error('❌ Simulation failed:', simulationError);

				// Handle specific simulation errors
				if (simulationError instanceof Error) {
					const errorMessage = simulationError.message.toLowerCase();

					if (
						errorMessage.includes('revert') ||
						errorMessage.includes('execution reverted')
					) {
						// Contract will revert - likely wrong move or salt combination
						setError(
							'Transaction will fail. The move you selected does not match your original commitment. Please try selecting the correct move that you originally committed to.'
						);
					} else if (
						errorMessage.includes('timeout') ||
						errorMessage.includes('time')
					) {
						setError('Game has timed out. The reveal period may have expired.');
					} else if (
						errorMessage.includes('already solved') ||
						errorMessage.includes('game over')
					) {
						setError('This game has already been solved.');
					} else if (
						errorMessage.includes('unauthorized') ||
						errorMessage.includes('not player1')
					) {
						setError('You are not authorized to reveal this game.');
					} else if (errorMessage.includes('player2 has not played')) {
						setError('Player 2 has not made their move yet.');
					} else if (errorMessage.includes('insufficient funds')) {
						setError('Insufficient funds for gas fees.');
					} else {
						setError(
							`Simulation failed: ${simulationError.message}. Please verify your move selection matches your original commitment.`
						);
					}
				} else {
					setError(
						'Transaction simulation failed. Please try selecting the correct move that you originally committed to.'
					);
				}
				return;
			}

			// If simulation passes, execute the actual transaction
			writeContract({
				address: contractAddress as `0x${string}`,
				abi: RPSabi,
				functionName: 'solve',
				args: [yourMove, saltBigInt],
			});

			// Calculate result for UI display (c2 is a bigint from viem)
			const opponentMove = Number(c2Data);
			const result = calculateResult(yourMove, opponentMove);
			const stakeInEth = formatEther(stakeData as bigint);

			setRevealed({
				contractAddress,
				yourMove,
				opponentMove,
				result,
				stake: stakeInEth,
			});
		} catch (err) {
			console.error('Error revealing move:', err);

			// Enhanced error handling for actual transaction
			if (err instanceof Error) {
				const errorMessage = err.message.toLowerCase();

				if (
					errorMessage.includes('user denied') ||
					errorMessage.includes('user rejected')
				) {
					setError('Transaction cancelled by user');
				} else if (errorMessage.includes('insufficient funds')) {
					setError('Insufficient funds for transaction');
				} else if (errorMessage.includes('gas')) {
					setError('Transaction failed due to gas issues');
				} else if (errorMessage.includes('nonce')) {
					setError('Transaction failed due to nonce issues. Please try again.');
				} else {
					setError(`Transaction failed: ${err.message}`);
				}
			} else {
				setError(
					'Failed to reveal move. Please check your move selection and try again.'
				);
			}
		}
	};

	// Handle successful transaction
	useEffect(() => {
		if (isConfirmed && revealed) {
			// Add a small delay to let user see the result
			const timer = setTimeout(() => {
				// Reset form after successful reveal
				setContractAddress('');
			}, 3000); // 3 seconds delay

			return () => clearTimeout(timer);
		}
	}, [isConfirmed]); // Only depend on isConfirmed, not revealed

	const getResultColor = (result: string) => {
		switch (result) {
			case 'win':
				return 'bg-green-500/10 border-green-500/30 text-green-300';
			case 'loss':
				return 'bg-red-500/10 border-red-500/30 text-red-300';
			case 'draw':
				return 'bg-yellow-500/10 border-yellow-500/30 text-yellow-300';
			default:
				return 'bg-slate-500/10 border-slate-500/30 text-slate-300';
		}
	};

	const getResultMessage = (result: string) => {
		switch (result) {
			case 'win':
				return 'You Won!';
			case 'loss':
				return 'You Lost';
			case 'draw':
				return "It's a Draw";
			default:
				return 'Unknown';
		}
	};

	return (
		<div className="space-y-6">
			{/* Contract Address Input */}
			<div>
				<label className="mb-2 block text-sm font-medium text-white">
					Contract Address to Reveal
				</label>
				<Input
					type="text"
					placeholder="0x..."
					value={contractAddress}
					onChange={(e) => setContractAddress(e.target.value)}
					className="border-purple-500/20 bg-slate-800/50 text-white placeholder:text-slate-500"
					disabled={isLoading}
				/>
				<p className="mt-1 text-xs text-slate-400">
					Enter the contract address of the game you created — your committed
					move is retrieved automatically to reveal.
				</p>
			</div>

			{error && (
				<Alert className="border-red-500/30 bg-red-500/10">
					<AlertDescription className="text-red-300">{error}</AlertDescription>
				</Alert>
			)}

			{revealed && (
				<Card className={`border-2 p-6 ${getResultColor(revealed.result)}`}>
					<div className="space-y-4">
						<div className="text-center">
							<p className="text-sm font-semibold">
								{getResultMessage(revealed.result)}
							</p>
							<p className="text-3xl font-bold">
								{revealed.result === 'win'
									? '🎉'
									: revealed.result === 'loss'
									? '😔'
									: '🤝'}
							</p>
						</div>

						<div className="grid grid-cols-2 gap-4">
							<div className="rounded-lg bg-slate-800/50 p-3 text-center">
								<p className="text-xs text-slate-400">Your Move</p>
								<p className="mt-2 text-2xl">
									{MOVE_EMOJIS[revealed.yourMove]}
								</p>
								<p className="mt-1 text-xs font-medium text-purple-300">
									{MOVE_NAMES[revealed.yourMove]}
								</p>
							</div>
							<div className="rounded-lg bg-slate-800/50 p-3 text-center">
								<p className="text-xs text-slate-400">Opponent&apos;s Move</p>
								<p className="mt-2 text-2xl">
									{MOVE_EMOJIS[revealed.opponentMove]}
								</p>
								<p className="mt-1 text-xs font-medium text-purple-300">
									{MOVE_NAMES[revealed.opponentMove]}
								</p>
							</div>
						</div>

						<div className="space-y-2 text-xs">
							<p className="text-slate-300">
								<span className="font-medium">
									{MOVE_NAMES[revealed.yourMove]}:
								</span>{' '}
								{getMoveDescription(revealed.yourMove)}
							</p>
							<p className="text-slate-300">
								<span className="font-medium">
									{MOVE_NAMES[revealed.opponentMove]}:
								</span>{' '}
								{getMoveDescription(revealed.opponentMove)}
							</p>
						</div>

						{revealed.result === 'win' && (
							<div className="rounded-lg bg-green-500/20 p-3 text-center">
								<p className="text-sm font-semibold text-green-300">
									You won {revealed.stake} ETH!
								</p>
							</div>
						)}
						{revealed.result === 'loss' && (
							<div className="rounded-lg bg-red-500/20 p-3 text-center">
								<p className="text-sm font-semibold text-red-300">
									You lost {revealed.stake} ETH
								</p>
							</div>
						)}
						{revealed.result === 'draw' && (
							<div className="rounded-lg bg-yellow-500/20 p-3 text-center">
								<p className="text-sm font-semibold text-yellow-300">
									Draw! Your {revealed.stake} ETH is returned
								</p>
							</div>
						)}
					</div>
				</Card>
			)}

			<Button
				onClick={handleRevealMove}
				disabled={isLoading || !contractAddress}
				className="w-full bg-linear-to-r from-purple-600 to-pink-600 hover:from-purple-700 hover:to-pink-700 disabled:opacity-50"
			>
				{isLoading ? 'Revealing Move...' : 'Reveal Move & Calculate Result'}
			</Button>
		</div>
	);
}
