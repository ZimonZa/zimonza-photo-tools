/** Error classes shared by every video module. Each sets `name` to its class name. */

export class InvalidTrimError extends Error {
  constructor(message = "The trim range is too short or outside the video.") {
    super(message);
    this.name = "InvalidTrimError";
  }
}

/** An edit value (speed, loop, volume, fades, split, clips, text) is out of range. The message is for the user. */
export class InvalidEditError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidEditError";
  }
}

export class ReverseTooLongError extends Error {
  /** Longest source (seconds) that can be reversed. */
  readonly maxSec: number;

  constructor(maxSec: number) {
    super(`Reverse works on up to ${maxSec} seconds of video. Trim it shorter.`);
    this.name = "ReverseTooLongError";
    this.maxSec = maxSec;
  }
}

export class InvalidSizeError extends Error {
  constructor(message = "The output size is too small or not a number.") {
    super(message);
    this.name = "InvalidSizeError";
  }
}

export class TargetTooSmallError extends Error {
  /** Smallest target (bytes) that would still give watchable quality for this length. */
  readonly minBytes: number;

  constructor(minBytes: number) {
    super("The target size is too small for this video length.");
    this.name = "TargetTooSmallError";
    this.minBytes = minBytes;
  }
}

export class TargetNotReachedError extends Error {
  constructor(message = "Could not get the video under the target size.") {
    super(message);
    this.name = "TargetNotReachedError";
  }
}

export class ExportCanceledError extends Error {
  constructor(message = "Export canceled.") {
    super(message);
    this.name = "ExportCanceledError";
  }
}

export class EngineUnsupportedError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "EngineUnsupportedError";
  }
}

/**
 * This browser can't make an output (a GIF, an MP3, a saved frame). Unlike an engine's own
 * `EngineUnsupportedError`, the message is written for the user and is shown as it is.
 */
export class OutputUnsupportedError extends EngineUnsupportedError {
  constructor(message: string) {
    super(message);
    this.name = "OutputUnsupportedError";
  }
}

/**
 * Neither engine can make this export: the fast engine failed or can't (`fastReason`), and the backup
 * engine's own precheck refused at every size (`backupReason`), so there was nothing to ask. With
 * `mp4Instead` the fast engine could make it as MP4. The message holds both reasons in the engines'
 * words and is never shown (`describeExportError` words them for the user); `cause` is the fast
 * engine's error, when it threw one.
 */
export class NoEngineError extends EngineUnsupportedError {
  readonly fastReason: string;
  readonly backupReason: string;
  readonly mp4Instead: boolean;

  constructor(fastReason: string, backupReason: string, mp4Instead = false, cause?: unknown) {
    super(`${backupReason} The fast engine can't either: ${fastReason}`, cause === undefined ? undefined : { cause });
    this.name = "NoEngineError";
    this.fastReason = fastReason;
    this.backupReason = backupReason;
    this.mp4Instead = mp4Instead;
  }
}
