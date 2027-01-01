// Daily job: handle ticker requests, refresh prices for picked assets, save scores, freeze finished groups.
import { runDaily } from './lib/daily-job.mjs';
import { adminClient } from './lib/db.mjs';
import { chart, quoteMany, sleep } from './lib/yahoo.mjs';

const result = await runDaily({ db: adminClient(), chart, quoteMany, sleep });
console.log(JSON.stringify(result, null, 2));
if (result.status === 'failed') process.exitCode = 1;
