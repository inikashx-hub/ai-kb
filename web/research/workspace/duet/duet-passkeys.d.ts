/**
 * Minimal zero-dependency CBOR decoder + WebAuthn Passkey registration and assertion verifier.
 */
export declare function decodeCbor(bytes: Uint8Array | ArrayLike<number> | ArrayBuffer): any;
export interface ParsedAuthenticatorData {
    rpIdHash: Uint8Array;
    flags: number;
    userPresent: boolean;
    userVerified: boolean;
    hasAttestedCredentialData: boolean;
    signCount: number;
    credentialId: Uint8Array | null;
    cosePublicKey: any;
}
export declare function parseAuthenticatorData(authDataInput: Uint8Array | string): ParsedAuthenticatorData;
export declare function coseKeyToSpkiBase64(coseKey: Record<string, any>): {
    spkiBase64: string;
    algorithm: number;
    kty: number;
};
export declare function derEcdsaToP1363(derSig: Uint8Array | ArrayLike<number>, coordinateLength?: number): Uint8Array;
export declare function verifyPasskeyRegistrationResponse({ clientDataJSONB64U, attestationObjectB64U, expectedChallenge, expectedOrigins, expectedRpIds, requireUserVerification, }: {
    clientDataJSONB64U: string;
    attestationObjectB64U: string;
    expectedChallenge: string;
    expectedOrigins: string[];
    expectedRpIds: string[];
    requireUserVerification?: boolean;
}): Promise<{
    ok: true;
    credentialId: string;
    publicKeySpki: string;
    algorithm: number;
    signCount: number;
    rpId: string;
    userVerified: boolean;
} | {
    ok: false;
    error: string;
}>;
export declare function verifyPasskeyAssertionResponse({ clientDataJSONB64U, authenticatorDataB64U, signatureB64U, expectedChallenge, expectedOrigins, expectedRpIds, publicKeySpki, algorithm, previousSignCount, requireUserVerification, }: {
    clientDataJSONB64U: string;
    authenticatorDataB64U: string;
    signatureB64U: string;
    expectedChallenge: string;
    expectedOrigins: string[];
    expectedRpIds: string[];
    publicKeySpki: string;
    algorithm?: number;
    previousSignCount?: number;
    requireUserVerification?: boolean;
}): Promise<{
    ok: true;
    signCount: number;
    rpId: string;
    userVerified: boolean;
} | {
    ok: false;
    error: string;
}>;
//# sourceMappingURL=duet-passkeys.d.ts.map