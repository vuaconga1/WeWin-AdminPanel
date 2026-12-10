/** Safe Zalo config for RSC → client (never includes app secret). */
export type ZaloPublicConfig = {
  appId: string;
  oaId: string;
  configured: boolean;
  hasSecret: boolean;
  /** OA access token already stored after OAuth. */
  authorized: boolean;
  oauthStartPath: string;
  oauthCallbackUrl: string;
  webhookUrl: string;
};
