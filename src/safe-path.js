const path = require('path');
const fs = require('fs');

function isInsideDirectory(root, candidate) {
  const relativePath = path.relative(root, candidate);
  return relativePath !== '..' &&
    !relativePath.startsWith(`..${path.sep}`) &&
    !path.isAbsolute(relativePath);
}

function resolveInsideDirectory(root, candidate) {
  if (typeof candidate !== 'string' || candidate.length === 0) {
    throw new TypeError('Path must be a non-empty string.');
  }

  if (path.win32.isAbsolute(candidate) && !path.isAbsolute(candidate)) {
    throw new Error('Path must remain inside the allowed directory.');
  }

  const resolvedRoot = path.resolve(root);
  const normalizedCandidate = candidate.replace(/[\\/]/g, path.sep);
  const resolvedCandidate = path.resolve(resolvedRoot, normalizedCandidate);

  if (!isInsideDirectory(resolvedRoot, resolvedCandidate)) {
    throw new Error('Path must remain inside the allowed directory.');
  }

  try {
    const realRoot = fs.realpathSync(resolvedRoot);
    let existingCandidate = resolvedCandidate;
    let realCandidate;
    while (!realCandidate) {
      try {
        realCandidate = fs.realpathSync(existingCandidate);
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
        const parent = path.dirname(existingCandidate);
        if (parent === existingCandidate) throw error;
        existingCandidate = parent;
      }
    }

    if (!isInsideDirectory(realRoot, realCandidate)) {
      throw new Error('Path must remain inside the allowed directory.');
    }
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }

  return resolvedCandidate;
}

module.exports = { resolveInsideDirectory };
