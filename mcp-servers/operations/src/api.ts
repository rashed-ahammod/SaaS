/**
 * A small client for the Amar Office REST API.
 *
 * It signs in once as ONE real user (workspace, login, password) and sends that
 * user's bearer token on every call. The server never touches the database: the
 * API's own permission checks, tenant isolation, approval rules and audit log
 * apply exactly as they do for the web app.
 */

export interface ApiConfig {
  baseUrl: string;
  workspace: string;
  login: string;
  password: string;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export interface Api {
  get<T = unknown>(path: string, query?: Record<string, string | undefined>): Promise<T>;
  post<T = unknown>(path: string, body: unknown): Promise<T>;
}

type FetchLike = typeof fetch;

/** A free-tier API can take about a minute to wake up. */
const TIMEOUT_MS = 60_000;

export function configFromEnv(env: NodeJS.ProcessEnv = process.env): ApiConfig {
  const missing = ['AMAR_WORKSPACE', 'AMAR_LOGIN', 'AMAR_PASSWORD'].filter(
    (k) => !env[k],
  );
  if (missing.length)
    throw new Error(
      `Missing environment variable(s): ${missing.join(', ')}. ` +
        'Set the Amar Office workspace code and the login of the user this server acts as.',
    );
  return {
    baseUrl: (env.AMAR_API_URL ?? 'http://localhost:3000').replace(/\/+$/, ''),
    workspace: env.AMAR_WORKSPACE!,
    login: env.AMAR_LOGIN!,
    password: env.AMAR_PASSWORD!,
  };
}

export class AmarApi implements Api {
  private token: string | null = null;

  constructor(
    private readonly config: ApiConfig,
    private readonly fetchImpl: FetchLike = fetch,
  ) {}

  get<T = unknown>(path: string, query?: Record<string, string | undefined>) {
    return this.request<T>('GET', path, undefined, query);
  }

  post<T = unknown>(path: string, body: unknown) {
    return this.request<T>('POST', path, body);
  }

  private async signIn(): Promise<string> {
    const res = await this.raw('POST', '/auth/login', {
      workspace: this.config.workspace,
      login: this.config.login,
      password: this.config.password,
    });
    const data = (await this.json(res)) as Record<string, unknown>;
    if (!res.ok) throw this.toError(res.status, data);
    if (data.mfaRequired)
      throw new ApiError(
        403,
        'AUTH_MFA_REQUIRED',
        'This account needs a two-step verification code, which an agent cannot supply. ' +
          'Use an account without a privileged role (an employee or a manager), or ask your Admin.',
      );
    if (typeof data.accessToken !== 'string')
      throw new ApiError(500, 'BAD_LOGIN_RESPONSE', 'The API did not return an access token.');
    return data.accessToken;
  }

  private async request<T>(
    method: 'GET' | 'POST',
    path: string,
    body?: unknown,
    query?: Record<string, string | undefined>,
    retried = false,
  ): Promise<T> {
    this.token ??= await this.signIn();
    const res = await this.raw(method, path, body, query, this.token);
    if (res.status === 401 && !retried) {
      this.token = null; // expired or ended: sign in once more
      return this.request<T>(method, path, body, query, true);
    }
    const data = await this.json(res);
    if (!res.ok) throw this.toError(res.status, data);
    return data as T;
  }

  private raw(
    method: string,
    path: string,
    body?: unknown,
    query?: Record<string, string | undefined>,
    token?: string,
  ) {
    const url = new URL(this.config.baseUrl + path);
    for (const [k, v] of Object.entries(query ?? {}))
      if (v !== undefined) url.searchParams.set(k, v);
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (token) headers.Authorization = `Bearer ${token}`;
    return this.fetchImpl(url, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    }).catch(() => {
      throw new ApiError(
        503,
        'API_UNREACHABLE',
        `Cannot reach the Amar Office API at ${this.config.baseUrl}. Check AMAR_API_URL and that the server is running (a free-tier server can take about a minute to wake up).`,
      );
    });
  }

  private async json(res: Response): Promise<unknown> {
    const text = await res.text();
    if (!text) return {};
    try {
      return JSON.parse(text);
    } catch {
      return { message: text.slice(0, 200) };
    }
  }

  private toError(status: number, data: unknown) {
    const d = (data ?? {}) as Record<string, unknown>;
    const message = Array.isArray(d.message)
      ? d.message.join('; ')
      : String(d.message ?? `The API answered ${status}.`);
    return new ApiError(status, String(d.code ?? `HTTP_${status}`), message);
  }
}
