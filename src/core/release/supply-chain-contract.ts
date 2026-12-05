export interface Dependency {
  readonly name: string;
  readonly version: string;
  readonly integrity: string;
  readonly license: string;
  readonly production: boolean;
}

export interface Vulnerability {
  readonly id: string;
  readonly package: string;
  readonly severity: 'low' | 'moderate' | 'high' | 'critical';
}

export interface Waiver {
  readonly id: string;
  readonly package: string;
  readonly version: string;
  readonly expiresAt: string;
  readonly reason: string;
}

export interface PolicyInput {
  readonly lockfile: string;
  readonly dependencies: readonly Dependency[];
  readonly allowedLicenses: readonly string[];
  readonly vulnerabilities: readonly Vulnerability[];
  readonly waivers: readonly Waiver[];
  readonly now: string;
}

export interface StoreInput {
  readonly target: 'chrome' | 'firefox';
  readonly version: string;
  readonly previousVersion: string;
  readonly icons: readonly {
    readonly size: number;
    readonly width: number;
    readonly height: number;
  }[];
  readonly description: string;
  readonly privacyUrl: string;
  readonly reviewerNotes: string;
  readonly reviewerParity: boolean;
}

export interface SupplyChainImplementation {
  sbom(lockfile: string, dependencies: readonly Dependency[]): string;
  auditPolicy(input: PolicyInput): readonly string[];
  validateStore(input: StoreInput): readonly string[];
  validateProvenance(workflow: string): readonly string[];
}
