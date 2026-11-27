// Pump.fun Sharpe Sprint — Cleanest Paper Bot Wins.
// One program, stdlib-only, deterministic. Speaks agent-fun/replay/v2 on stdin/stdout
// through the kit's own shim (vendor/makefun-bot.ts); the strategy lives in strategy.ts.
import { runBot } from './vendor/makefun-bot.ts';
import { createStrategy } from './strategy.ts';

await runBot(createStrategy());
