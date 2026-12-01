#!/usr/bin/env node
import { main } from './cli.js';
import { processContext } from './context.js';

process.exitCode = await main(
  process.argv.slice(2),
  processContext(process.cwd()),
);
