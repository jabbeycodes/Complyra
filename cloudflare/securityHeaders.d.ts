export declare const COMMON_HEADERS: Record<string, string>;
export declare function appCsp(supabaseUrl: string | undefined): string;
export declare const MARKETING_CSP: string;
export declare const MARKETING_FILES: string[];
export declare function renderHeadersFile(supabaseUrl: string | undefined): string;
export declare function withSecurityHeaders(response: Response, csp: string): Response;
