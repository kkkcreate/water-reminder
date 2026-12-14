import { packagedExecutable, runSmoke } from './desktop-smoke.mjs';

runSmoke(packagedExecutable(process.argv[2]), { relaunch: true });
