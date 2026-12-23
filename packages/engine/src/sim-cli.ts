import { runBotSimulation } from './bot.js';

const count = Number(process.argv[2] ?? 1000);
const players = (Number(process.argv[3] ?? 4) === 3 ? 3 : 4) as 3 | 4;

const start = Date.now();
const summary = runBotSimulation(count, players, 'hollowhearth-sim');
const elapsedMs = Date.now() - start;

console.log(`Hollowhearth Bot Simulation (${count} games, ${players} players) in ${elapsedMs}ms:`);
console.log(JSON.stringify(summary, null, 2));

if (summary.crashes > 0 || summary.stalls > 0) {
  process.exit(1);
}
