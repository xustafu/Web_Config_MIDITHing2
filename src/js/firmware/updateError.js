/**
 * Error with a message meant for the user, thrown by the firmware loaders.
 * needsClick: the browser refused a chooser because the user's click is too old.
 */
export class UpdateError extends Error {
  constructor(message, { needsClick = false } = {}) {
    super(message);
    this.needsClick = needsClick;
  }
}
