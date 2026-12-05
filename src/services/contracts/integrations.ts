// AI model calls are intentionally NOT part of this interface. Every model call is a
// paid integration credit, so it must run inside a backend function that has already
// verified identity, athlete ownership, entitlement and the per-athlete spend ledger
// (base44/shared/aiGuard.ts). Exposing a generic InvokeLLM here let any client code
// spend credits with no server-side gate at all.
export interface IntegrationsService {
  uploadPublicFile(file: File | Blob | string, options?: Record<string, any>): Promise<any>;
  uploadPrivateFile(file: File | Blob | string, options?: Record<string, any>): Promise<any>;
  generateImage(payload: Record<string, any>): Promise<any>;
  generateSpeech(payload: Record<string, any>): Promise<any>;
  sendEmail(payload: Record<string, any>): Promise<any>;
  createFileSignedUrl(payload: Record<string, any>): Promise<any>;
  extractDataFromUploadedFile(payload: Record<string, any>): Promise<any>;
}

export interface ConnectorGateway {
  airtable(action: string, payload: Record<string, any>): Promise<any>;
  github(action: string, payload: Record<string, any>): Promise<any>;
  [key: string]: (action: string, payload: Record<string, any>) => Promise<any>;
}