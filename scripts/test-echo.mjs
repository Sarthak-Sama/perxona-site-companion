// Plain-node tests for the echo filter and cue stripping. Run: node scripts/test-echo.mjs  (node >= 22.6 type stripping)
import { checkEcho, stripMotion } from '../sdk/src/voice/echo.ts';

let fail = 0;
const ok = (name, cond, extra = '') => { console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${cond ? '' : '  ' + extra}`); if (!cond) fail++; };

const NOW = 1_000_000;
// What the avatar said in the real session (e805), turn 1.
const spoken = [
  { text: 'Hi there!', at: NOW - 8000 },
  { text: "I'm your Nimbus Cloud helper — I can find things on the site or change settings for you.", at: NOW - 7000 },
  { text: 'What would you like me to do?', at: NOW - 1500 },
];
const check = (transcript, extra = {}) => checkEcho({ transcript, spoken, speaking: true, stoppedAt: 0, now: NOW, ...extra });
const J = (r) => JSON.stringify(r);

// --- the real false positives --------------------------------------------------------------
let r = check('Can you help me find my developer API keys');
ok('real session: "Can you help me find my developer API keys" is NOT echo (speaking)', !r.echo, J(r));
r = check('Can you help me find my keys');
ok('real session: dropped "Can you help me find my keys" is NOT echo (speaking)', !r.echo, J(r));
r = check('Can you help me find my developer API keys', { speaking: false, stoppedAt: NOW - 100 });
ok('same, within the 800 ms tail', !r.echo, J(r));

// --- true echoes ---------------------------------------------------------------------------
r = check('What would you like me to do');
ok('echo: whole sentence transcribed back', r.echo, J(r));
r = check('would you like me to do');
ok('echo: partial (tail of sentence)', r.echo, J(r));
r = check('I am your Nimbus Cloud helper I can find things on the site');
ok('echo: long sentence, "I am" vs "I\'m"', r.echo, J(r));
r = check('your nimbus cloud helper I can find things or change settings for you');
ok('echo: long partial', r.echo, J(r));
r = check('nimbus cloud helper I can find things on the site or change the settings for you');
ok('echo: one inserted word (ratio rule)', r.echo, J(r));
r = check('What would you like me to do', { speaking: false, stoppedAt: NOW - 500 });
ok('echo: within 800 ms after avatar stopped', r.echo, J(r));

// --- never drop when the avatar is silent --------------------------------------------------
r = check('What would you like me to do', { speaking: false, stoppedAt: NOW - 1200 });
ok('not echo: verbatim but avatar stopped 1.2 s ago', !r.echo, J(r));
r = check('What would you like me to do', { speaking: false, stoppedAt: 0 });
ok('not echo: verbatim but avatar silent', !r.echo, J(r));
r = check('What would you like me to do', { spoken: [{ text: 'What would you like me to do?', at: NOW - 60_000 }] });
ok('not echo: spoken text is stale (60 s)', !r.echo, J(r));

// --- barge-in phrases ----------------------------------------------------------------------
for (const p of ['stop', 'wait', 'wait no, the other one', 'no not that one', 'yes', 'go ahead', 'open the keys tab', 'I want to change my settings', 'can you find the change settings page for me']) {
  r = check(p);
  ok(`barge-in while speaking: "${p}"`, !r.echo, J(r));
}

// --- motion cues ---------------------------------------------------------------------------
ok('strip full cue', stripMotion('Hi there! [MOTION 01M27F61DYS4G5AR9V65Y5S3RQ:1]') === 'Hi there!');
ok('strip cue mid text', stripMotion('Hi [MOTION abc:1] there') === 'Hi there');
ok('strip half-streamed cue', stripMotion('Do you want that? [MOTION 01M27F6') === 'Do you want that?');
ok('strip bare "[MOT"', stripMotion('Okay. [MOT') === 'Okay.');
ok('keeps normal brackets', stripMotion('Use [Settings] now') === 'Use [Settings] now');

console.log(fail ? `\n${fail} FAILED` : '\nall passed');
process.exit(fail ? 1 : 0);
