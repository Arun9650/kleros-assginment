'use client';

import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { config } from '@/config';
import { HasherAbi, RPSabi } from '@/constants/abi';
import { byteCodehasher } from '@/constants/byteCodeHasher';
import { byteCodeRPS } from '@/constants/byteCodeRSP';
import {
	MOVES,
	MOVE_EMOJIS,
	MOVE_NAMES,
	formatAddress,
} from '@/lib/contract-utils';
import { useState } from 'react';
import { toast } from 'sonner';
import { isAddress, parseEther } from 'viem';
import {
	useAccount,
} from 'wagmi';
import {
	deployContract,
	getBalance,
	readContract,
	waitForTransactionReceipt,
} from 'wagmi/actions';

type LoadingStep =
	| 'idle'
	| 'deploying-hasher'
	| 'waiting-hasher'
	| 'generating-commitment'
	| 'deploying-rps'
	| 'waiting-rps'
	| 'storing-data'
	| 'completed';

// Fire-and-forget request to the server route that submits the freshly deployed
// contract to Etherscan for source verification. Kept off the critical path so
// it never blocks or breaks game creation.
async function verifyOnEtherscan(payload: {
	address: string;
	contract: 'RPS' | 'Hasher';
	commitment?: string;
	opponent?: string;
}): Promise<{ ok: boolean; error?: string }> {
	try {
		const res = await fetch('/api/verify-contract', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(payload),
		});
		return await res.json();
	} catch (err) {
		return { ok: false, error: err instanceof Error ? err.message : 'Request failed' };
	}
}

export function CreateGameForm() {
	const { address, chain } = useAccount();
	const explorerUrl = chain?.blockExplorers?.default.url;
	const [selectedMove, setSelectedMove] = useState<number | null>(null);
	const [stake, setStake] = useState('');
	const [opponent, setOpponent] = useState('');
	const [gameCreated, setGameCreated] = useState<{
		commitment: string;
		contractAddress: string;
	} | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [loadingStep, setLoadingStep] = useState<LoadingStep>('idle');
	const [hasherTxHash, setHasherTxHash] = useState<string | null>(null);
	const [rpsTxHash, setRpsTxHash] = useState<string | null>(null);

	const [copiedAddress, setCopiedAddress] = useState(false);

	// AI opponent state
	const [playVsAI, setPlayVsAI] = useState(false);
	const [aiAddress, setAiAddress] = useState<string | null>(null);
	const [aiJoining, setAiJoining] = useState(false);
	const [aiResult, setAiResult] = useState<{ move: number; txHash: string } | null>(
		null
	);

	const isLoading = loadingStep !== 'idle' && loadingStep !== 'completed';

	const getLoadingMessage = (): string => {
		switch (loadingStep) {
			case 'deploying-hasher':
				return 'Deploying Hasher Contract...';
			case 'waiting-hasher':
				return 'Waiting for Hasher Contract confirmation...';
			case 'generating-commitment':
				return 'Generating commitment hash...';
			case 'deploying-rps':
				return 'Deploying RPS Game Contract...';
			case 'waiting-rps':
				return 'Waiting for Game Contract confirmation...';
			case 'storing-data':
				return 'Storing game data...';
			case 'completed':
				return 'Game Created Successfully!';
			default:
				return 'Processing...';
		}
	};

	const getButtonText = (): string => {
		if (loadingStep === 'idle') return 'Create Game';
		if (loadingStep === 'completed') return 'Create Another Game';
		return getLoadingMessage();
	};

	const handleCreateGame = async () => {
		setError(null);
		setLoadingStep('idle');

		// Validation
		if (!selectedMove) {
			setError('Please select a move');
			return;
		}
		if (!stake || !validateStakeAmount(stake)) {
			setError('Please enter a valid stake amount (0.000001 - 10 ETH)');
			return;
		}
		if (!opponent || !isAddress(opponent)) {
			setError('Please enter a valid opponent address');
			return;
		}
		if (!address) {
			setError('Please connect your wallet');
			return;
		}
		if (opponent.toLowerCase() === address.toLowerCase()) {
			setError('You cannot play against yourself');
			return;
		}

		// Check sufficient balance
		const hasSufficientBalance = await checkSufficientBalance(stake);
		if (!hasSufficientBalance) {
			setError('Insufficient ETH balance for this stake amount');
			return;
		}

		try {
			await deployHasherContract();
		} catch (err) {
			console.error('Error creating game:', err);

			// Handle user rejection specifically
			if (err instanceof Error) {
				if (
					err.message.includes('User denied') ||
					err.message.includes('User rejected') ||
					err.message.includes('rejected the request') ||
					err.message.includes('User cancelled')
				) {
					setError('Transaction cancelled by user');
					toast.error('Transaction was cancelled');
				} else if (err.message.includes('insufficient funds')) {
					setError('Insufficient funds for transaction');
					toast.error('Insufficient funds');
				} else if (err.message.includes('gas')) {
					setError('Transaction failed due to gas issues');
					toast.error('Gas estimation failed');
				} else {
					setError('Failed to create game. Please try again.');
					toast.error('Failed to create game');
				}
			} else {
				setError('An unexpected error occurred');
				toast.error('Unexpected error');
			}

			setLoadingStep('idle');
		}
	};

	const generateSaltWeb = async (): Promise<bigint> => {
		const array = new Uint8Array(32);
		crypto.getRandomValues(array);
		const hexString =
			'0x' +
			Array.from(array, (byte) => byte.toString(16).padStart(2, '0')).join('');
		return BigInt(hexString);
	};

	// Toggle "Play against AI": fetch the agent address and lock the opponent
	// field to it, or clear it when turning the mode off.
	const handleToggleAI = async () => {
		const next = !playVsAI;
		setError(null);

		if (!next) {
			setPlayVsAI(false);
			setOpponent('');
			return;
		}

		try {
			let addr = aiAddress;
			if (!addr) {
				const res = await fetch('/api/ai/join');
				const data = await res.json();
				if (!data.ok || !data.address) {
					throw new Error(data.error || 'Could not reach the AI agent');
				}
				addr = data.address as string;
				setAiAddress(addr);
			}
			setOpponent(addr);
			setPlayVsAI(true);
		} catch (err) {
			setPlayVsAI(false);
			setError(
				err instanceof Error ? err.message : 'Failed to load the AI opponent'
			);
			toast.error('Could not load the AI opponent');
		}
	};

	// After a game is created, ask the agent to join and stake its move.
	const summonAI = async (gameAddress: string) => {
		setAiJoining(true);
		toast.info('🤖 AI opponent is joining the game…');
		try {
			const res = await fetch('/api/ai/join', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ contractAddress: gameAddress }),
			});
			const data = await res.json();
			if (data.ok) {
				setAiResult({ move: data.move, txHash: data.txHash });
				toast.success(
					'🤖 AI joined and played its move! Reveal yours to settle the game.'
				);
			} else {
				toast.error(`AI could not join: ${data.error ?? 'unknown error'}`);
			}
		} catch {
			toast.error('AI could not join the game.');
		} finally {
			setAiJoining(false);
		}
	};

	// Function to deploy a new RPS contract
	const deployHasherContract = async () => {
		try {
			setLoadingStep('deploying-hasher');

			const salt = await generateSaltWeb();
			console.log('Generated salt:', salt.toString());

			// Deploy Hasher Contract
			const hasherTxHash = await deployContract(config, {
				abi: HasherAbi,
				bytecode: byteCodehasher as `0x${string}`,
				account: address,
				gas: BigInt(570560),
			});

			setHasherTxHash(hasherTxHash);

			setLoadingStep('waiting-hasher');

			// Wait for hasher deployment
			const hasherReceipt = await waitForTransactionReceipt(config, {
				hash: hasherTxHash,
			});

			const hasherAddress = hasherReceipt.contractAddress;
			// Verify the Hasher on Etherscan in the background (no constructor args).
			if (hasherAddress) {
				void verifyOnEtherscan({ address: hasherAddress, contract: 'Hasher' });
			}

			if (hasherAddress && selectedMove !== null) {
				setLoadingStep('generating-commitment');

				// Generate commitment hash
				const commitmentHash = await readContract(config, {
					abi: HasherAbi,
					address: hasherAddress as `0x${string}`,
					functionName: 'hash',
					args: [selectedMove, salt],
				});


				setLoadingStep('deploying-rps');

				// Deploy RPS Contract
				const rpsTxHash = await deployContract(config, {
					abi: RPSabi,
					bytecode: byteCodeRPS as `0x${string}`,
					account: address,
					gas: BigInt(5705600),
					value: parseEther(stake),
					args: [commitmentHash, opponent as `0x${string}`],
				});

				setRpsTxHash(rpsTxHash);

				setLoadingStep('waiting-rps');

				// Wait for RPS deployment
				const rpsReceipt = await waitForTransactionReceipt(config, {
					hash: rpsTxHash,
				});

				const RSPContractAddress = rpsReceipt.contractAddress as string;

				setLoadingStep('storing-data');

				// Persist the reveal data (move + salt) server-side, keyed by the
				// contract address, so the game can be revealed from just its address.
				await storeGameData(
					RSPContractAddress,
					selectedMove,
					salt,
					commitmentHash as string
				);

				// Submit the RPS game contract to Etherscan for verification (background).
				toast.info('Submitting contract for Etherscan verification…');
				void verifyOnEtherscan({
					address: RSPContractAddress,
					contract: 'RPS',
					commitment: commitmentHash as string,
					opponent,
				}).then((r) => {
					if (r.ok) toast.success('Contract verified on Etherscan ✅');
					else toast.error(`Etherscan verification failed: ${r.error ?? 'unknown error'}`);
				});

				// Add small delay for better UX
				await new Promise((resolve) => setTimeout(resolve, 500));

				setLoadingStep('completed');

				setGameCreated({
					commitment: commitmentHash as string,
					contractAddress: RSPContractAddress as string,
				});

				// Show success toast
				toast.success(
					'🎮 Game created successfully! Share the contract address with your opponent.'
				);

				// If playing against the AI, have the agent join and stake its move.
				if (playVsAI) {
					void summonAI(RSPContractAddress);
				}
			}
		} catch (error) {
			console.error('Deployment error:', error);
			setLoadingStep('idle');

			// Re-throw the error to be handled by handleCreateGame
			throw error;
		}
	};

	// Persist the reveal data (move + salt) to the server, keyed by contract
	// address. Throws on failure so the create flow surfaces the error — without
	// this data the creator cannot reveal later.
	const storeGameData = async (
		contractAddress: string,
		move: number,
		salt: bigint,
		commitment: string
	) => {
		const res = await fetch('/api/game', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({
				contractAddress,
				move,
				salt: salt.toString(), // uint256 as a string to avoid JSON bigint issues
				commitment,
			}),
		});
		const data = await res.json().catch(() => ({ ok: false }));
		if (!data.ok) {
			throw new Error(data.error || 'Failed to store game data for reveal');
		}
	};

	// Validate stake amount
	const validateStakeAmount = (amount: string): boolean => {
		const stake = parseFloat(amount);
		return stake >= 0.000001 && stake <= 10; // Min 0.000001 ETH, Max 10 ETH
	};

	// Add this function to handle copying
	const handleCopyAddress = async (address: string) => {
		try {
			await navigator.clipboard.writeText(address);
			setCopiedAddress(true);
			toast.success('Contract address copied to clipboard!');

			// Reset the copied state after 2 seconds
			setTimeout(() => {
				setCopiedAddress(false);
			}, 2000);
		} catch (err) {
			console.error('Failed to copy address:', err);
			toast.error('Failed to copy address');
		}
	};

	// Add this function before the handleCreateGame function
	const checkSufficientBalance = async (
		stakeAmount: string
	): Promise<boolean> => {
		try {
			if (!address) {
				return false;
			}

			const stakeInWei = parseEther(stakeAmount);

			// Get the user's current ETH balance
			const userBalance = await getBalance(config, {
				address: address,
			});

			// Check if balance is sufficient (including some buffer for gas fees)
			const gasBuffer = parseEther('0.001'); // Reserve 0.001 ETH for gas fees
			const requiredAmount = stakeInWei + gasBuffer;

			return userBalance.value >= requiredAmount;
		} catch (error) {
			console.error('Error checking balance:', error);
			return false;
		}
	};

	// Add a function to reset the form for creating another game
	const resetForm = () => {
		setLoadingStep('idle');
		setGameCreated(null);
		setSelectedMove(null);
		setStake('');
		setOpponent('');
		setError(null);
		setHasherTxHash(null);
		setRpsTxHash(null);
		setAiResult(null);
		// Keep AI mode on if it was selected, and re-lock the opponent to the agent.
		if (playVsAI && aiAddress) {
			setOpponent(aiAddress);
		} else {
			setPlayVsAI(false);
		}
	};

	// Update the button click handler
	const handleButtonClick = () => {
		if (loadingStep === 'completed') {
			resetForm();
		} else {
			handleCreateGame();
		}
	};

	return (
		<div className="space-y-6">
			{/* Loading Progress Card */}
			{isLoading && (
				<Card className="border-blue-500/30 bg-blue-500/10 p-4">
					<div className="space-y-3">
						<div className="flex items-center space-x-3">
							<div className="h-5 w-5 animate-spin rounded-full border-2 border-blue-500 border-t-transparent"></div>
							<p className="text-sm font-medium text-blue-300">
								{getLoadingMessage()}
							</p>
						</div>

						{/* Progress Steps */}
						<div className="space-y-2">
							<div className="flex items-center space-x-2 text-xs">
								<div
									className={`h-2 w-2 rounded-full ${
										[
											'deploying-hasher',
											'waiting-hasher',
											'generating-commitment',
											'deploying-rps',
											'waiting-rps',
											'storing-data',
											'completed',
										].includes(loadingStep)
											? 'bg-green-500'
											: 'bg-gray-500'
									}`}
								></div>
								<span className="text-slate-400">Deploy Hasher Contract</span>
								{hasherTxHash && (
									<span className="text-blue-400">
										({hasherTxHash.slice(0, 10)}...)
									</span>
								)}
							</div>

							<div
								className={`flex items-center space-x-2 text-xs transition-opacity ${
									[
										'generating-commitment',
										'deploying-rps',
										'waiting-rps',
										'storing-data',
										'completed',
									].includes(loadingStep)
										? 'opacity-100'
										: 'opacity-50'
								}`}
							>
								<div
									className={`h-2 w-2 rounded-full ${
										[
											'generating-commitment',
											'deploying-rps',
											'waiting-rps',
											'storing-data',
											'completed',
										].includes(loadingStep)
											? 'bg-green-500'
											: 'bg-gray-500'
									}`}
								></div>
								<span className="text-slate-400">Generate Commitment</span>
							</div>

							<div
								className={`flex items-center space-x-2 text-xs transition-opacity ${
									[
										'deploying-rps',
										'waiting-rps',
										'storing-data',
										'completed',
									].includes(loadingStep)
										? 'opacity-100'
										: 'opacity-50'
								}`}
							>
								<div
									className={`h-2 w-2 rounded-full ${
										[
											'deploying-rps',
											'waiting-rps',
											'storing-data',
											'completed',
										].includes(loadingStep)
											? 'bg-green-500'
											: 'bg-gray-500'
									}`}
								></div>
								<span className="text-slate-400">Deploy Game Contract</span>
								{rpsTxHash && (
									<span className="text-blue-400">
										({rpsTxHash.slice(0, 10)}...)
									</span>
								)}
							</div>

							<div
								className={`flex items-center space-x-2 text-xs transition-opacity ${
									['storing-data', 'completed'].includes(loadingStep)
										? 'opacity-100'
										: 'opacity-50'
								}`}
							>
								<div
									className={`h-2 w-2 rounded-full ${
										['storing-data', 'completed'].includes(loadingStep)
											? 'bg-green-500'
											: 'bg-gray-500'
									}`}
								></div>
								<span className="text-slate-400">Store Game Data</span>
							</div>
						</div>
					</div>
				</Card>
			)}

			{/* Move Selection */}
			<div>
				<label className="mb-3 block text-sm font-medium text-white">
					Select Your Move
				</label>
				<div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
					{Object.entries(MOVES).map(([name, value]) => (
						<button
							key={value}
							onClick={() => setSelectedMove(value)}
							disabled={isLoading}
							className={`rounded-lg border-2 p-4 text-center transition-all disabled:opacity-50 ${
								selectedMove === value
									? 'border-purple-500 bg-purple-500/20'
									: 'border-purple-500/20 bg-slate-800/50 hover:border-purple-500/50'
							}`}
						>
							<div className="text-2xl">{MOVE_EMOJIS[value]}</div>
							<div className="mt-2 text-xs font-medium text-purple-300">
								{name}
							</div>
						</button>
					))}
				</div>
			</div>

			{/* Stake Input */}
			<div>
				<label className="mb-2 block text-sm font-medium text-white">
					Stake (ETH)
				</label>
				<Input
					type="number"
					placeholder="0.01"
					value={stake}
					onChange={(e) => setStake(e.target.value)}
					className="border-purple-500/20 bg-slate-800/50 text-white placeholder:text-slate-500"
					step="0.001"
					min="0"
					disabled={isLoading}
				/>
				<p className="mt-1 text-xs text-slate-400">
					Minimum stake: 0.000001 ETH
				</p>
			</div>

			{/* Opponent Address Input */}
			<div>
				<div className="mb-2 flex items-center justify-between">
					<label className="block text-sm font-medium text-white">
						Opponent Address
					</label>
					<button
						type="button"
						onClick={handleToggleAI}
						disabled={isLoading}
						className={`rounded-full border px-3 py-1 text-xs font-medium transition-all disabled:opacity-50 ${
							playVsAI
								? 'border-purple-500 bg-purple-500/20 text-purple-200'
								: 'border-purple-500/30 bg-slate-800/50 text-purple-300 hover:border-purple-500/60'
						}`}
					>
						🤖 {playVsAI ? 'Playing vs AI' : 'Play against AI'}
					</button>
				</div>
				<Input
					type="text"
					placeholder="0x..."
					value={opponent}
					onChange={(e) => setOpponent(e.target.value)}
					className="border-purple-500/20 bg-slate-800/50 text-white placeholder:text-slate-500"
					disabled={isLoading}
					readOnly={playVsAI}
				/>
				<p className="mt-1 text-xs text-slate-400">
					{playVsAI
						? '🤖 The AI agent will join and play automatically after you create the game.'
						: 'Enter the Ethereum address of your opponent'}
				</p>
			</div>

			{error && (
				<Alert className="border-red-500/30 bg-red-500/10">
					<AlertDescription className="text-red-300">{error}</AlertDescription>
				</Alert>
			)}

			{gameCreated && (
				<Card className="border-green-500/30 bg-green-500/10 p-4">
					<div className="space-y-2">
						<p className="text-sm font-semibold text-green-300">
							Game Created Successfully!
						</p>
						<div className="space-y-1 text-xs text-green-200">
							<div className="flex items-center justify-between">
								<div className="flex-1">
									<span className="font-medium">Contract Address:</span>{' '}
									<span className="break-all">
										{gameCreated.contractAddress}
										<button
											onClick={() =>
												handleCopyAddress(gameCreated.contractAddress)
											}
											className="ml-2 rounded p-1 text-green-400 hover:bg-green-500/20 hover:text-green-300 transition-colors"
											title="Copy address"
										>
											{copiedAddress ? '✅' : '📋'}
										</button>
										{explorerUrl && (
											<a
												href={`${explorerUrl}/address/${gameCreated.contractAddress}`}
												target="_blank"
												rel="noopener noreferrer"
												className="ml-1 text-green-400 underline hover:text-green-300"
												title="View on block explorer"
											>
												View on explorer ↗
											</a>
										)}
									</span>
								</div>
							</div>
							<p>
								<span className="font-medium">Your Move:</span>{' '}
								{selectedMove !== null ? MOVE_NAMES[selectedMove] : ''}{' '}
								{selectedMove !== null ? MOVE_EMOJIS[selectedMove] : ''}
							</p>
							<p>
								<span className="font-medium">Stake:</span> {stake} ETH
							</p>
							<p>
								<span className="font-medium">Opponent:</span>{' '}
								{formatAddress(opponent)}
							</p>
						</div>
						{playVsAI ? (
							<div className="mt-3 rounded-lg border border-purple-500/30 bg-purple-500/10 p-3">
								{aiJoining && (
									<div className="flex items-center gap-2 text-xs text-purple-200">
										<div className="h-3 w-3 animate-spin rounded-full border-2 border-purple-400 border-t-transparent"></div>
										<span>🤖 AI opponent is joining and staking its move…</span>
									</div>
								)}
								{aiResult && (
									<div className="space-y-1 text-xs text-purple-200">
										<p className="font-semibold text-purple-300">
											🤖 AI opponent joined and played!
										</p>
										<p>
											<span className="font-medium">AI&apos;s Move:</span>{' '}
											{MOVE_NAMES[aiResult.move]} {MOVE_EMOJIS[aiResult.move]}
										</p>
										<p>
											Now open the{' '}
											<span className="font-medium">Play Move</span> tab and
											reveal your move to settle the game.
										</p>
									</div>
								)}
								{!aiJoining && !aiResult && (
									<p className="text-xs text-purple-200">
										🤖 The AI opponent will join automatically…
									</p>
								)}
							</div>
						) : (
							<p className="mt-3 text-xs text-green-300">
								Share the Contract Address with your opponent so they can join.
								Your move is securely committed and will be revealed after they
								join.
							</p>
						)}
					</div>
				</Card>
			)}

			<Button
				onClick={handleButtonClick}
				disabled={isLoading || (!selectedMove && loadingStep === 'idle')}
				className="w-full bg-linear-to-r from-purple-600 to-pink-600 hover:from-purple-700 hover:to-pink-700 disabled:opacity-50"
			>
				{isLoading && (
					<div className="mr-2 h-4 w-4 animate-spin rounded-full border-2 border-white border-t-transparent"></div>
				)}
				{loadingStep === 'completed' && (
					<div className="mr-2 text-green-400">✅</div>
				)}
				{getButtonText()}
			</Button>
		</div>
	);
}
