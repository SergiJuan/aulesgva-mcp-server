export class MoodleError extends Error {
  constructor(
    message: string,
    readonly errorcode: string = 'unknown',
    readonly fn?: string,
  ) {
    super(message);
    this.name = 'MoodleError';
  }

  /** A short hint that helps the model (and the user) understand what to do next. */
  get hint(): string | undefined {
    switch (this.errorcode) {
      case 'invalidtoken':
      case 'invalidlogin':
        return 'Authentication failed. Check AULES_USER/AULES_PASSWORD (or AULES_TOKEN).';
      case 'accessexception':
      case 'nopermissions':
      case 'requireloginerror':
        return 'Aules says this user is not allowed to do that (or the function is not exposed to the mobile service).';
      case 'servicenotavailable':
        return 'The web service function is not available on this Aules site.';
      case 'cannotsubmit':
      case 'submissionnotopen':
        return 'The assignment is not open for submissions (closed, locked, or past the cut-off date).';
      default:
        return undefined;
    }
  }
}
