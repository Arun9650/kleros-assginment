import {
	HASHER_CONTRACT_NAME,
	RPS_CONTRACT_NAME,
	RPS_OPTIMIZER_ENABLED,
	RPS_OPTIMIZER_RUNS,
	RPS_SOLC_VERSION,
	RPS_SOURCE,
} from '@/constants/rpsSource';
import { NextResponse } from 'next/server';
import { encodeAbiParameters, isAddress } from 'viem';

// Allow up to 60s (Vercel's max on the Hobby plan) since Etherscan queues
// verification and we poll for the result.
export const maxDuration = 60;

// Sepolia. Etherscan's V2 API is multi-chain via the `chainid` query param.
const CHAIN_ID = 11155111;
const ETHERSCAN_API = 'https://api.etherscan.io/v2/api';

type VerifyBody = {
	address: string;
	contract: 'RPS' | 'Hasher';
	// RPS constructor args (ignored for the Hasher, which has no constructor).
	commitment?: string;
	opponent?: string;
};

async function etherscan(params: Record<string, string>, method: 'GET' | 'POST') {
	const url = `${ETHERSCAN_API}?chainid=${CHAIN_ID}`;
	const res =
		method === 'POST'
			? await fetch(url, {
					method: 'POST',
					headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
					body: new URLSearchParams(params).toString(),
			  })
			: await fetch(`${url}&${new URLSearchParams(params).toString()}`);
	return (await res.json()) as { status: string; message: string; result: string };
}

function encodeConstructorArgs(commitment: string, opponent: string): string {
	// RPS constructor: (bytes32 _c1Hash, address _j2)
	const encoded = encodeAbiParameters(
		[{ type: 'bytes32' }, { type: 'address' }],
		[commitment as `0x${string}`, opponent as `0x${string}`]
	);
	return encoded.slice(2); // Etherscan wants the hex without the 0x prefix.
}

export async function POST(request: Request) {
	const apiKey = process.env.ETHERSCAN_API_KEY;
	if (!apiKey) {
		return NextResponse.json(
			{ ok: false, error: 'ETHERSCAN_API_KEY is not configured on the server.' },
			{ status: 500 }
		);
	}

	let body: VerifyBody;
	try {
		body = await request.json();
	} catch {
		return NextResponse.json({ ok: false, error: 'Invalid JSON body.' }, { status: 400 });
	}

	const { address, contract } = body;
	if (!address || !isAddress(address)) {
		return NextResponse.json({ ok: false, error: 'A valid contract address is required.' }, { status: 400 });
	}
	if (contract !== 'RPS' && contract !== 'Hasher') {
		return NextResponse.json({ ok: false, error: 'contract must be "RPS" or "Hasher".' }, { status: 400 });
	}

	const params: Record<string, string> = {
		apikey: apiKey,
		module: 'contract',
		action: 'verifysourcecode',
		codeformat: 'solidity-single-file',
		sourceCode: RPS_SOURCE,
		contractaddress: address,
		contractname: contract === 'RPS' ? RPS_CONTRACT_NAME : HASHER_CONTRACT_NAME,
		compilerversion: RPS_SOLC_VERSION,
		optimizationUsed: RPS_OPTIMIZER_ENABLED ? '1' : '0',
		runs: String(RPS_OPTIMIZER_RUNS),
	};

	if (contract === 'RPS') {
		if (!body.commitment || !body.opponent || !isAddress(body.opponent)) {
			return NextResponse.json(
				{ ok: false, error: 'RPS verification requires commitment and opponent.' },
				{ status: 400 }
			);
		}
		// Note: Etherscan's field is historically misspelled "constructorArguements".
		params.constructorArguements = encodeConstructorArgs(body.commitment, body.opponent);
	}

	// Etherscan may not have indexed the freshly deployed contract yet; retry a few times.
	let submit = await etherscan(params, 'POST');
	for (let i = 0; i < 4 && /unable to locate|does not have|not indexed/i.test(submit.result ?? ''); i++) {
		await new Promise((r) => setTimeout(r, 4000));
		submit = await etherscan(params, 'POST');
	}

	// status "1" -> result is a GUID. Anything else -> result is an error message.
	if (submit.status !== '1') {
		// "already verified" is a success from our point of view.
		if (/already verified/i.test(submit.result ?? '')) {
			return NextResponse.json({ ok: true, alreadyVerified: true, message: submit.result });
		}
		return NextResponse.json({ ok: false, error: submit.result || submit.message }, { status: 502 });
	}

	const guid = submit.result;

	// Poll for the final verification status.
	for (let i = 0; i < 6; i++) {
		await new Promise((r) => setTimeout(r, 4000));
		const status = await etherscan(
			{ apikey: apiKey, module: 'contract', action: 'checkverifystatus', guid },
			'GET'
		);
		if (/pending/i.test(status.result ?? '')) continue;
		if (status.status === '1' || /pass|verified/i.test(status.result ?? '')) {
			return NextResponse.json({ ok: true, guid, message: status.result });
		}
		return NextResponse.json({ ok: false, guid, error: status.result }, { status: 502 });
	}

	// Still pending after polling; return the GUID so the caller can check later.
	return NextResponse.json({ ok: true, guid, pending: true, message: 'Verification submitted; still processing.' });
}
