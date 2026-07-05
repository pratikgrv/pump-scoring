import * as fs from "fs";
import * as readline from "readline";

interface TradeEvent {
  txType: string;
  price: number;
  marketCapSol: number;
  solAmount: number;
  tokenAmount: number;
  block: number;
  timestamp: number;
  signature: string;
}

async function main() {
  const path = "D:\\pump-ml-outputs\\mint_history_HmqANGiqQdoSxabqzBMGkbmRxR3PaCzes5c2vTvapump.jsonl";
  if (!fs.existsSync(path)) {
    console.error("❌ File not found:", path);
    return;
  }

  const rl = readline.createInterface({
    input: fs.createReadStream(path),
    crlfDelay: Infinity,
  });

  let launchEvent: any = null;
  let migrateEvent: any = null;
  let peakEvent: TradeEvent | null = null;
  let lastEvent: any = null;
  let eventCount = 0;

  for await (const line of rl) {
    if (!line.trim()) continue;
    eventCount++;
    const event = JSON.parse(line);
    const txType = event.txType || event.action || "";
    
    if (txType === "create") {
      launchEvent = event;
    } else if (txType === "migrate") {
      migrateEvent = event;
    }
    
    const mcapSol = event.marketCapSol ?? event.marketCapQuote ?? 0;
    const price = event.price ?? 0;
    
    if (txType === "buy" || txType === "sell") {
      if (!peakEvent || mcapSol > peakEvent.marketCapSol) {
        peakEvent = {
          txType,
          price,
          marketCapSol: mcapSol,
          solAmount: event.solAmount ?? event.quoteAmount ?? 0,
          tokenAmount: event.tokenAmount ?? 0,
          block: event.block ?? 0,
          timestamp: event.timestamp ?? 0,
          signature: event.signature || ""
        };
      }
    }
    
    lastEvent = event;
  }

  console.log("=".repeat(85));
  console.log("           🔍 RAW BLOCKCHAIN EVENT INSPECTION REPORT (HmqANGiq...)");
  console.log("=".repeat(85));
  console.log(`Total Events Extracted: ${eventCount}`);
  
  if (launchEvent) {
    console.log("\n🚀 1. LAUNCH STATUS (create event):");
    console.log(`   - Block:         ${launchEvent.block}`);
    console.log(`   - Timestamp:     ${new Date(launchEvent.timestamp).toUTCString()}`);
    console.log(`   - Init Price:    ${launchEvent.price} SOL`);
    console.log(`   - Init MCAP SOL: ${launchEvent.marketCapSol} SOL`);
    console.log(`   - Creator Snipe: ${launchEvent.initialBuy?.toLocaleString()} tokens`);
  } else {
    console.log("\n🚀 1. LAUNCH STATUS: 'create' event not found in stream.");
  }

  if (migrateEvent) {
    console.log("\n🎓 2. GRADUATION STATUS (migrate event):");
    console.log(`   - Block:         ${migrateEvent.block}`);
    console.log(`   - Timestamp:     ${new Date(migrateEvent.timestamp).toUTCString()}`);
    console.log(`   - MCAP SOL:      ${migrateEvent.marketCapSol ?? migrateEvent.marketCapQuote} SOL`);
    console.log(`   - Signature:     ${migrateEvent.signature}`);
  } else {
    console.log("\n🎓 2. GRADUATION STATUS: 'migrate' event not found in stream.");
  }

  if (peakEvent) {
    console.log("\n👑 3. PEAK VALUATION IN RAW STREAM (buy/sell events):");
    console.log(`   - Block:         ${peakEvent.block}`);
    console.log(`   - Timestamp:     ${new Date(peakEvent.timestamp).toUTCString()}`);
    console.log(`   - Tx Type:       ${peakEvent.txType.toUpperCase()}`);
    console.log(`   - Peak Price:    ${peakEvent.price} SOL`);
    console.log(`   - Peak MCAP SOL: ${peakEvent.marketCapSol} SOL`);
    console.log(`   - Tx Size:       ${peakEvent.solAmount} SOL (${peakEvent.tokenAmount.toLocaleString()} tokens)`);
    console.log(`   - Signature:     ${peakEvent.signature}`);
  } else {
    console.log("\n👑 3. PEAK VALUATION: No buy/sell events found.");
  }

  if (lastEvent) {
    console.log("\n🏁 4. LAST EVENT RECORDED IN STREAM:");
    console.log(`   - Block:         ${lastEvent.block}`);
    console.log(`   - Timestamp:     ${new Date(lastEvent.timestamp).toUTCString()}`);
    console.log(`   - Tx Type:       ${(lastEvent.txType || lastEvent.action || "").toUpperCase()}`);
    console.log(`   - Final MCAP SOL:${lastEvent.marketCapSol ?? lastEvent.marketCapQuote} SOL`);
  }

  console.log("=".repeat(85));
}

main().catch(console.error);
