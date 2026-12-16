const tests = [];

function test(name, run) {
  tests.push({ name, run });
}

async function runTests() {
  let failures = 0;

  for (const { name, run } of tests) {
    try {
      await run();
      console.log(`PASS ${name}`);
    } catch (error) {
      failures += 1;
      console.error(`FAIL ${name}`);
      console.error(error);
    }
  }

  console.log(`\n${tests.length - failures}/${tests.length} tests passed.`);
  if (failures) process.exitCode = 1;
}

async function withFakeClock(run) {
  const originalNow = Date.now;
  const originalSetTimeout = global.setTimeout;
  const originalClearTimeout = global.clearTimeout;
  const scheduled = [];
  const cleared = [];
  let now = 1000;

  Date.now = () => now;
  global.setTimeout = (callback, delay) => {
    const timer = { callback, delay };
    scheduled.push(timer);
    return timer;
  };
  global.clearTimeout = timer => cleared.push(timer);

  try {
    await run({
      scheduled,
      cleared,
      setNow(value) {
        now = value;
      },
    });
  } finally {
    Date.now = originalNow;
    global.setTimeout = originalSetTimeout;
    global.clearTimeout = originalClearTimeout;
  }
}

module.exports = { test, runTests, withFakeClock };
