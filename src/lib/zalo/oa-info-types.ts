/** Client-safe OA info DTOs. Do not import server-only modules here. */

export type OaConversationInfoDto = {
  id: string;
  userId: string;
  customerName: string;
  avatarUrl: string | null;
  userAlias: string | null;
  userExternalId: string | null;
  isFollower: boolean | null;
  sharedName: string | null;
  phone: string | null;
  address: string | null;
  city: string | null;
  district: string | null;
  userDob: string | null;
  tags: string[];
  notes: string | null;
  lastInboundAt: string | null;
  csWindowOpen: boolean;
  csWindowEndsAt: string | null;
  quota: {
    lastInteraction: string | null;
    promotionDailyRemain: number | null;
    promotionMonthlyRemain: number | null;
  } | null;
  customInfo: Record<string, string> | null;
  customInfoAvailable: boolean;
  oaTags: string[];
  zns: {
    available: boolean;
    dailyQuota: number | null;
    remainingQuota: number | null;
  };
};

export type OaAccountInfoDto = {
  oa?: Record<string, unknown> | null;
  templates?: Array<{
    templateId: string;
    templateName: string;
    status: string;
  }>;
  templatesAvailable?: boolean;
};

export type OaZbsTemplateDetailDto = {
  templateId: string;
  templateName: string;
  status: string;
  listParams: Array<{ name: string; require: boolean; type: string }>;
  previewUrl: string | null;
};
