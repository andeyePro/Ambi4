/**
 * The version as a person reads it. package.json has to hold semver, so
 * "27.0.0-beta.1" there is "27.0 beta 1" on the page, 27.1.0 is "27.1" and a
 * bug-fix release 27.1.1 keeps its third number. The first number follows
 * Apple's year (docs/deploying.md § Version numbers).
 *
 * @returns {{ number: string, beta: string, text: string }}
 */
export function displayVersion(semver) {
  const m = /^(\d+)\.(\d+)\.(\d+)(?:-beta\.(\d+))?$/.exec(String(semver ?? ''));
  if (!m) throw new Error(`package.json version "${semver}" is not N.N.N or N.N.N-beta.N`);
  const [, year, update, fix, build] = m;
  const number = `${year}.${update}${fix === '0' ? '' : `.${fix}`}`;
  const beta = build === undefined ? '' : `beta ${build}`;
  return { number, beta, text: beta ? `${number} ${beta}` : number };
}
