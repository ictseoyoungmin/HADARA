/** The selected 0.x release lines: stable, DB alpha and release candidate. */
export function isPublishableReleaseVersion(value: string): boolean {
  return /^0\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-(?:alpha|rc)\.(?:0|[1-9]\d*))?$/.test(value);
}
