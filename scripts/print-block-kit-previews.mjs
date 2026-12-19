import { blockKitPreviews } from '../app/lib/slack.mjs';

process.stdout.write(`${JSON.stringify(blockKitPreviews, null, 2)}\n`);
