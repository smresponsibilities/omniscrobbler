/** Build-time contract only. No extension runtime imports or publishing credentials. */
export type StoreTarget = 'chrome' | 'firefox';

export interface ReleaseEntry {
  readonly path: string;
  readonly bytes: Uint8Array;
  readonly mode: number;
  readonly modifiedAt: number;
}

export interface SourceEntry extends ReleaseEntry {
  readonly tracked: boolean;
}

export interface SourceBundle {
  readonly archive: Uint8Array;
  readonly reviewerInstructions: string;
}

export interface DestinationDisclosure {
  readonly id: string;
  readonly availability: 'active' | 'disabled';
  readonly connectionAvailability: 'active' | 'disabled';
  readonly endpointKind: 'fixed' | 'configured';
  readonly origins: readonly string[];
}

export interface DisclosureInput {
  readonly privacy: string;
  readonly chrome: string;
  readonly firefox: string;
  readonly manifests: Readonly<Record<StoreTarget, unknown>>;
  readonly destinations: readonly DestinationDisclosure[];
}

export type ReleaseIssueCode =
  | 'manifest-version'
  | 'permission'
  | 'host-permission'
  | 'csp'
  | 'gecko'
  | 'remote-code'
  | 'noncharacter'
  | 'invalid-utf8'
  | 'forbidden-file'
  | 'html-sink'
  | 'dynamic-code'
  | 'disclosure'
  | 'reproducibility'
  | 'reviewer-parity'
  | 'missing-check';

export interface ReleaseIssue {
  readonly code: ReleaseIssueCode;
  readonly path: string;
}

export interface AuditResult {
  readonly issues: readonly ReleaseIssue[];
  readonly reviewerNotes: readonly string[];
}

export interface CompilerException {
  readonly path: string;
  readonly sha256: string;
  readonly expression: string;
  readonly occurrences: number;
}

export type ReleaseCheck = 'manifest' | 'bundle' | 'privacy' | 'source';

export interface VerificationInput {
  readonly commit: string;
  readonly builds: Readonly<Record<StoreTarget, readonly [Uint8Array, Uint8Array]>>;
  readonly source: Uint8Array;
  readonly reviewerFirefox: Uint8Array;
  readonly checks: Readonly<Partial<Record<ReleaseCheck, AuditResult>>>;
}

export interface ReleaseReport {
  readonly commit: string;
  readonly passed: boolean;
  readonly exitCode: 0 | 1;
  readonly sha256: Readonly<Record<StoreTarget | 'source', string>>;
  readonly issues: readonly ReleaseIssue[];
  readonly reviewerNotes: readonly string[];
}

export interface ReleaseImplementation {
  packExtension(target: StoreTarget, entries: readonly ReleaseEntry[]): Uint8Array;
  packSource(entries: readonly SourceEntry[], commit: string, firefoxSha256: string): SourceBundle;
  auditManifest(target: StoreTarget, manifest: unknown): AuditResult;
  auditBundle(
    entries: readonly ReleaseEntry[],
    exceptions: readonly CompilerException[],
  ): AuditResult;
  auditPrivacy(input: DisclosureInput): AuditResult;
  verifyRelease(input: VerificationInput): ReleaseReport;
}
