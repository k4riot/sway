import test from 'node:test';
import assert from 'node:assert/strict';
import { nextRun, lastDue, describe as say, parseWhen, parseScheduleCommand } from '../ui/js/schedule-core.js';

// Wed 10 Dec 2025, 10:30 local time
const WED = new Date(2025, 11, 10, 10, 30).getTime();
const at = (d, h, m = 0) => new Date(2025, 11, d, h, m).getTime();

test('next run for each kind of rule', () => {
  assert.equal(nextRun({ kind: 'daily', time: '09:00' }, WED), at(11, 9));
  assert.equal(nextRun({ kind: 'daily', time: '18:15' }, WED), at(10, 18, 15));
  assert.equal(nextRun({ kind: 'weekdays', time: '09:00' }, at(12, 10)), at(15, 9)); // Fri after 9 -> Mon
  assert.equal(nextRun({ kind: 'weekly', day: 1, time: '08:00' }, WED), at(15, 8));
  assert.equal(nextRun({ kind: 'hours', every: 3, anchor: at(10, 9) }, WED), at(10, 12));
});

test('finds the run that was missed while Sway was closed', () => {
  assert.equal(lastDue({ kind: 'daily', time: '09:00' }, WED), at(10, 9));
  assert.equal(lastDue({ kind: 'weekdays', time: '09:00' }, at(14, 12)), at(12, 9)); // Sunday -> Friday
});

test('plain English rules', () => {
  assert.deepEqual(parseWhen('every weekday at 9am'), { kind: 'weekdays', time: '09:00' });
  assert.deepEqual(parseWhen('daily 18:30'), { kind: 'daily', time: '18:30' });
  assert.deepEqual(parseWhen('every Monday 10pm'), { kind: 'weekly', day: 1, time: '22:00' });
  assert.deepEqual(parseWhen('every 3 hours'), { kind: 'hours', every: 3 });
  assert.deepEqual(parseWhen('hourly'), { kind: 'hours', every: 1 });
  assert.deepEqual(parseWhen('every morning'), { kind: 'daily', time: '09:00' });
  assert.deepEqual(parseWhen('every night'), { kind: 'daily', time: '02:00' });
  assert.equal(parseWhen('fix the tests'), null);
});

test('the /schedule command', () => {
  assert.deepEqual(parseScheduleCommand('every weekday at 9:30: fix the failing tests'), { rule: { kind: 'weekdays', time: '09:30' }, task: 'fix the failing tests' });
  assert.deepEqual(parseScheduleCommand('every night - update dependencies and run the tests'), { rule: { kind: 'daily', time: '02:00' }, task: 'update dependencies and run the tests' });
  assert.equal(parseScheduleCommand('fix the failing tests'), null);
});

test('describes rules', () => {
  assert.match(say({ kind: 'weekdays', time: '09:00' }), /^Every weekday at 9:00/);
  assert.equal(say({ kind: 'hours', every: 1 }), 'Every hour');
  assert.match(say({ kind: 'weekly', day: 5, time: '17:00' }), /^Every Friday at/);
});
