export interface Envelope {
  readonly version: 1;
  readonly keyVersion: number;
  readonly iterations: number;
  readonly salt: string;
  readonly nonce: string;
  readonly ciphertext: string;
}

export interface Clock {
  readonly wall: number;
  readonly logical: number;
  readonly device: string;
}

export interface Operation {
  readonly id: string;
  readonly entity: 'occurrence' | 'pin' | 'triage';
  readonly key: string;
  readonly clock: Clock;
  readonly value: unknown;
  readonly deleted?: boolean;
}

export interface LogicalState {
  readonly operations: readonly Operation[];
  readonly replayIds: readonly string[];
}

export interface TransportGate {
  readonly trustedUi: boolean;
  readonly hostPermission: boolean;
  readonly approvedEndpoint: boolean;
}

export type TransportKind = 'gist' | 'webdav' | 's3';

export interface S3Credentials {
  readonly accessKeyId: string;
  readonly secretAccessKey: string;
  readonly region: string;
  readonly sessionToken?: string;
}

export interface Transport {
  readonly readOnly?: boolean;
  push(envelope: Envelope): Promise<void>;
  pull(): Promise<Envelope>;
}

export interface EncryptedSyncImplementation {
  encrypt(passphrase: string, value: unknown, keyVersion: number): Promise<Envelope>;
  decrypt(passphrase: string, envelope: Envelope): Promise<unknown>;
  rotate(oldPassphrase: string, newPassphrase: string, envelope: Envelope): Promise<Envelope>;
  merge(operations: readonly Operation[]): LogicalState;
  createTransport(input: {
    readonly kind: TransportKind;
    readonly endpoint: string;
    readonly gate: () => Promise<TransportGate>;
    readonly authorization?: string;
    readonly s3Credentials?: S3Credentials;
    readonly now?: () => Date;
    readonly fetch: typeof fetch;
  }): Transport;
}
