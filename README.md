# 🖖 Spockchain

**Trustless Rock-Paper-Scissors-Lizard-Spock on Ethereum, with an autonomous AI opponent.**

A decentralized implementation of the classic "Rock Paper Scissors Lizard Spock" game on the Ethereum blockchain. Two players stake ETH and the smart contract escrows the pot and pays out the winner — no trusted middleman. Fairness is enforced with cryptographic commitments so a move can't be seen or changed before the opponent commits.

## 🌟 Features

- **🔗 Blockchain-powered**: Built on Ethereum using smart contracts for fair gameplay
- **🎯 Extended Rules**: Classic Rock Paper Scissors with Spock and Lizard moves
- **🔒 Commit-Reveal Scheme**: Cryptographic commitment prevents move revelation before both players commit
- **🤖 Autonomous AI Opponent**: A server-side agent with its own wallet joins your game, matches the stake, plays, and defends its funds via on-chain timeouts
- **💰 ETH Stakes**: Players stake ETH on game outcomes
- **📱 Responsive UI**: Beautiful, modern interface built with Next.js and Tailwind CSS
- **🔌 Wallet Integration**: Connect with MetaMask and other Web3 wallets
- **⚡ Real-time Updates**: Live game state updates using wagmi hooks

## 🎲 Game Rules

The game follows the extended Rock Paper Scissors rules:

- **Rock** crushes **Scissors** and **Lizard**
- **Paper** covers **Rock** and disproves **Spock**
- **Scissors** cuts **Paper** and decapitates **Lizard**
- **Lizard** eats **Paper** and poisons **Spock**
- **Spock** vaporizes **Rock** and smashes **Scissors**

## 🔄 Game Flow

```mermaid
flowchart TD
    Start([Connect Wallet on Sepolia]) --> Create

    subgraph P1[Player 1]
        Create["Create Game tab<br/>pick move + salt + stake + opponent"]
        Create --> Commit["commitment = keccak256(move, salt)<br/>move + salt saved server-side, keyed by contract address"]
        Commit --> Deploy["Deploy RPS contract<br/>(stake locked in escrow)"]
    end

    Deploy -->|share contract address| S0

    subgraph P2[Player 2]
        S0{{State: CREATED}} --> Join["Join Game tab<br/>pick move, match stake"]
        Join --> Play2["play() — move sent in clear<br/>(stake locked)"]
    end

    Play2 --> S1{{State: JOINED}}

    subgraph Reveal[Player 1 reveals]
        S1 --> RevealMove["Play Move tab<br/>solve(move, salt)"]
        RevealMove --> Verify["Contract verifies commitment<br/>+ decides winner"]
    end

    Verify --> S2{{State: COMPLETED}}
    S2 --> Payout([Winner paid<br/>tie → both refunded])

    %% Timeout branches
    S1 -.->|P1 never reveals<br/>> 5 min| T2["Claim Timeout tab<br/>j2Timeout() → P2 takes both stakes"]
    S0 -.->|P2 never joins<br/>> 5 min| T1["Claim Timeout tab<br/>j1Timeout() → P1 refunded"]
    T1 --> Claimed([State: CLAIMED])
    T2 --> Claimed
```

**Escrow & fairness:** stakes are held by the deployed `RPS` contract; the commit-reveal scheme (P1's move is a hash until reveal) prevents P2 from reacting to P1's move, and the 5-minute timeouts stop either side from stalling to trap the other's stake.

## 🚀 Getting Started

### Prerequisites

- Node.js 18+
- pnpm (recommended) or npm
- MetaMask or compatible Web3 wallet
- Sepolia testnet ETH for testing

### Installation

1. **Clone the repository**

   ```bash
   git clone <repository-url>
   cd spockchain
   ```

2. **Install dependencies**

   ```bash
   pnpm install
   ```

3. **Start the development server**

   ```bash
   pnpm dev
   ```

4. **Open your browser**
   Navigate to [http://localhost:3000](http://localhost:3000)

### Build for Production

```bash
pnpm build
pnpm start
```

## 🎮 How to Play

### 1. Connect Your Wallet

- Click "Connect Wallet" and select your preferred wallet
- Ensure you're connected to Sepolia testnet
- Make sure you have some test ETH for gas fees and stakes

### 2. Create a Game

- Go to the "Create Game" tab
- Select your move (Rock, Paper, Scissors, Lizard, or Spock)
- Set the stake amount (0.000001 - 10 ETH)
- Enter your opponent's wallet address
- Click "Create Game" and confirm the transaction

### 3. Join a Game

- Go to the "Join Game" tab
- Enter the contract address shared by Player 1
- Select your move
- Confirm the stake amount matches
- Click "Commit Your Move" and confirm the transaction

### 4. Reveal and Resolve

- Go to the "Play Move" tab
- Enter the contract address
- Player 1 reveals their move first
- The smart contract automatically determines the winner
- Winner receives the total stake (minus gas fees)

## 🏗️ Technical Architecture

### Smart Contracts

- **RPS Contract**: Main game logic with commit-reveal scheme
- **Hasher Contract**: Generates cryptographic commitments for moves
- **Deployed on Sepolia**: Testnet deployment for safe testing

### Etherscan Verification

Each game deploys fresh `RPS` and `Hasher` instances from the precompiled
bytecode in `constants/`. After every deployment, the app automatically submits
the contract to Etherscan for source verification via the server route
`app/api/verify-contract/route.ts`.

The canonical Solidity source is `contracts/RPS.sol` (also embedded in
`constants/rpsSource.ts`, which the route uses). It reproduces the deployed
bytecode byte-for-byte with these settings — **do not change them or
verification will fail**:

| Setting        | Value                        |
| -------------- | ---------------------------- |
| Compiler       | `v0.4.26+commit.4563c3fc`    |
| Optimizer      | Disabled                     |
| EVM version    | default (byzantium)          |

Requires an Etherscan (V2, multi-chain) API key in the `ETHERSCAN_API_KEY`
environment variable. It is read only on the server and never exposed to the
browser. For local dev put it in `.env`; for Vercel add it under
**Project → Settings → Environment Variables**.

> Because the deployed bytecode is identical for every game, verifying one
> instance also marks all other identical deployments as a matching (verified)
> contract on Etherscan.

### Frontend Stack

- **Next.js 16**: React framework with App Router
- **TypeScript**: Type-safe development
- **Tailwind CSS**: Utility-first styling
- **Wagmi**: Ethereum React hooks
- **Viem**: TypeScript Ethereum library
- **Reown AppKit**: Web3 wallet connection

### Key Components

- `GameBoard`: Main game interface with tabbed navigation
- `CreateGameForm`: Game creation with cryptographic commitment
- `JoinGameForm`: Join existing games as Player 2
- `PlayMoveForm`: Reveal moves and resolve games

## 🔧 Development

### Project Structure

```
├── app/                    # Next.js app directory
│   ├── globals.css        # Global styles
│   ├── layout.tsx         # Root layout
│   └── page.tsx           # Home page
├── components/            # React components
│   ├── ui/               # Reusable UI components
│   ├── game-board.tsx    # Main game interface
│   ├── create-game-form.tsx
│   ├── join-game-form.tsx
│   └── play-move-form.tsx
├── constants/            # Contract ABIs and constants
├── lib/                  # Utility functions
├── providers/            # Web3 providers
└── public/              # Static assets
```

### Scripts

- `pnpm dev`: Start development server
- `pnpm build`: Build for production
- `pnpm start`: Start production server
- `pnpm lint`: Run ESLint

### Environment Setup

Create a `.env.local` file:

```env
NEXT_PUBLIC_PROJECT_ID=your_reown_project_id
```

## 🔐 Security Features

- **Commit-Reveal Scheme**: Prevents front-running and ensures fair play
- **Salt Generation**: Random salt ensures move privacy
- **Smart Contract Validation**: All game logic enforced on-chain
- **Timeout Mechanisms**: Games can be resolved if players become inactive

## 🌐 Deployment

### Vercel (Recommended)

1. Connect your GitHub repository to Vercel
2. Add environment variables in Vercel dashboard
3. Deploy automatically on push to main branch

### Manual Deployment

```bash
pnpm build
# Deploy the .next folder to your hosting service
```

## 🐛 Troubleshooting

### Common Issues

**Wallet Connection Issues**

- Ensure you're on Sepolia testnet
- Clear browser cache and try again
- Check if wallet is unlocked

**Transaction Failures**

- Verify sufficient ETH balance for gas + stake
- Check network congestion
- Ensure contract addresses are correct

**Game State Issues**

- Refresh the page to reload contract state
- Verify both players have committed moves
- Check if game timeout has expired

## 🤝 Contributing

1. Fork the repository
2. Create a feature branch (`git checkout -b feature/amazing-feature`)
3. Commit your changes (`git commit -m 'Add some amazing feature'`)
4. Push to the branch (`git push origin feature/amazing-feature`)
5. Open a Pull Request

## 📄 License

This project is licensed under the MIT License - see the LICENSE file for details.

## 🙏 Acknowledgments

- **Kleros**: For the assignment and smart contract specifications
- **The Big Bang Theory**: For popularizing the Spock/Lizard variation
- **Ethereum Community**: For the amazing developer tools and ecosystem

---

**⚠️ Disclaimer**: This is a test application on Sepolia testnet. Do not use real ETH or deploy to mainnet without proper security audits.
