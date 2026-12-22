import { createApi } from "@reduxjs/toolkit/query/react";
import { baseQueryWithKeycloakRefresh } from "./baseQueryWithKeycloak";

/**
 * Types génériques (ne plus mentionner Brevo côté front)
 */
export type EmailTemplate = {
  id: number;
  name: string;
  subject: string;
  isActive?: boolean;
};

export type SendCampaignDto = {
  templateId: number;
  name?: string;
  groupIds?: string[];
  subGroupIds?: string[];
  attachmentUrl?: string;
  scheduledAt?: string;
  /** Après « Approuver » : retirer les sous-groupes déjà en vérification. */
  excludePendingOverlap?: boolean;
};

/**
 * Réponse de l'envoi : envoyée tout de suite (aucune adresse à vérifier), ou en
 * attente de la vérification Bouncer (envoi automatique à la fin).
 */
export type SendCampaignResult =
  | {
      outcome: "SENT";
      campaignId: number;
      tempListId?: number;
      scheduledAt: string | null;
      recipientsLogged?: number;
      /** Hard bounces + adresses exclues par une vérification encore valable. */
      excludedCount: number;
    }
  | {
      outcome: "VERIFYING";
      emailSendId: string;
      recipientsCount: number;
      toVerifyCount: number;
      excludedCount: number;
    };

// --- Vérification des emails (sans campagne) ---

export type VerifyEmailsDto = {
  groupIds?: string[];
  subGroupIds?: string[];
};

/** Répartition des contacts choisis (mêmes règles qu'avant une campagne). */
export type VerifyEmailsCounts = {
  total: number;
  toVerify: number;
  alreadyValid: number;
  excluded: number;
  hardBounce: number;
  inProgress: number;
};

export type VerifyEmailsPreview = VerifyEmailsCounts & {
  /** Crédits Bouncer restants (null : inconnu ou rien à vérifier). */
  credits: number | null;
};

export type EmailVerificationStatus =
  "VERIFYING" | "SENDING" | "SENT" | "DONE" | "FAILED";

/** CAMPAIGN : avant l'envoi d'une campagne ; VERIFY_ONLY : bouton dédié. */
export type EmailVerificationKind = "CAMPAIGN" | "VERIFY_ONLY";

export type EmailVerification = {
  id: string;
  kind: EmailVerificationKind;
  /** Objet de la campagne (vérification avant campagne). */
  campaignSubject?: string | null;
  status: EmailVerificationStatus;
  failureReason?: string | null;
  subGroups: { id: string; name: string; groupName: string }[];
  toVerifyCount?: number | null;
  stats?: {
    deliverable: number;
    risky: number;
    undeliverable: number;
    unknown: number;
  } | null;
  creditsUsed?: number | null;
  createdAt: string;
  updatedAt: string;
};

export const EMAIL_VERIFICATION_STATUS_LABEL: Record<
  EmailVerificationStatus,
  string
> = {
  VERIFYING: "Vérification en cours",
  SENDING: "Envoi de la campagne en cours",
  SENT: "Terminée, campagne envoyée",
  DONE: "Terminée",
  FAILED: "Échec",
};

// --- Email transactionnel (mode Call) ---

export type TransactionalEmailStatus =
  | "SENT"
  | "DELIVERED"
  | "OPENED"
  | "CLICKED"
  | "SOFT_BOUNCE"
  | "HARD_BOUNCE"
  | "BLOCKED"
  | "SPAM"
  | "UNSUBSCRIBED";

export const TRANSACTIONAL_STATUS_LABEL: Record<
  TransactionalEmailStatus,
  string
> = {
  SENT: "Envoyé",
  DELIVERED: "Délivré",
  OPENED: "Ouvert",
  CLICKED: "Cliqué",
  SOFT_BOUNCE: "Soft bounce",
  HARD_BOUNCE: "Hard bounce",
  BLOCKED: "Bloqué",
  SPAM: "Spam",
  UNSUBSCRIBED: "Désabonné",
};

/** Statuts en échec (affichés en rouge). */
export const TRANSACTIONAL_FAILED_STATUSES = new Set<TransactionalEmailStatus>([
  "SOFT_BOUNCE",
  "HARD_BOUNCE",
  "BLOCKED",
  "SPAM",
  "UNSUBSCRIBED",
]);

export type TransactionalEmail = {
  id: string;
  contactId: string;
  email: string;
  contactFirstName: string;
  contactLastName: string;
  groupName: string;
  subGroupName: string;
  templateId: number;
  templateName: string;
  subject: string;
  senderEmail: string;
  senderName: string;
  status: TransactionalEmailStatus;
  statusReason?: string | null;
  sentAt: string;
  deliveredAt?: string | null;
  openedAt?: string | null;
  clickedAt?: string | null;
  bouncedAt?: string | null;
};

export type TransactionalEmailDto = { contactId: string; templateId: number };

export type TransactionalEmailPreview = {
  subject: string;
  htmlContent: string;
  to: { email: string; name: string };
  /** Envoi impossible d'avance : hard_bounce ou raison Bouncer. */
  blockedReason: string | null;
  /** L'adresse sera vérifiée par Bouncer à l'envoi (1 crédit). */
  needsVerification: boolean;
};

/** Statut d'une campagne en attente de vérification (EmailSend.status). */
export const EMAIL_SEND_VERIFYING_STATUS = "Vérification Bouncer en cours";

export type NamedSubGroup = { id: string; name: string };

/** 409 : sous-groupes déjà en vérification Bouncer pour ce template. */
export type PendingVerificationConflict = {
  /** ALL_SUBGROUPS_PENDING : rien ne reste à envoyer. */
  allPending: boolean;
  pendingSubGroups: NamedSubGroup[];
  remainingSubGroups: NamedSubGroup[];
};

export function getPendingVerificationConflict(
  err: unknown
): PendingVerificationConflict | null {
  const e = err as {
    status?: unknown;
    data?: {
      code?: unknown;
      pendingSubGroups?: NamedSubGroup[];
      remainingSubGroups?: NamedSubGroup[];
    };
  };
  if (e?.status !== 409) return null;
  const code = e.data?.code;
  if (
    code !== "CAMPAIGN_VERIFICATION_PENDING" &&
    code !== "ALL_SUBGROUPS_PENDING"
  ) {
    return null;
  }
  return {
    allPending: code === "ALL_SUBGROUPS_PENDING",
    pendingSubGroups: e.data?.pendingSubGroups ?? [],
    remainingSubGroups: e.data?.remainingSubGroups ?? [],
  };
}

// Messages serveur en anglais (anciens) : traduits pour l'utilisateur.
const SEND_ERROR_FR: Record<string, string> = {
  "No new recipients for this template and selection.":
    "Aucun nouveau destinataire pour ce template et cette sélection : ils l'ont déjà reçu.",
  "Empty selection (no subGroups resolved).": "Aucun sous-groupe sélectionné.",
};

/** Message lisible d'une erreur d'envoi de campagne. */
export function getSendCampaignErrorMessage(err: unknown): string {
  const e = err as { status?: unknown; data?: { message?: unknown } };
  const raw = e?.data?.message;
  const message = Array.isArray(raw) ? raw.join(", ") : raw;
  if (typeof message === "string" && message.trim()) {
    return SEND_ERROR_FR[message] ?? message;
  }
  if (e?.status === "FETCH_ERROR") return "Serveur injoignable.";
  return "Erreur inattendue lors de l'envoi.";
}

/**
 * ✅ NEW: DTO pour "marqué comme déjà envoyé" (sans envoi)
 * On supporte groupIds/subGroupIds côté API, mais dans l'écran NewEmail
 * on enverra uniquement subGroupIds pour éviter d'inclure tout un groupe.
 */
export type MarkCampaignAsSentDto = {
  templateId: number;
  groupIds?: string[];
  subGroupIds?: string[];
};

/**
 * ✅ NEW: résultat côté backend (proposition alignée avec ce qu'on a implémenté serveur)
 */
export type MarkCampaignAsSentResult = {
  ok: true;
  emailSendId: string;
  templateId: number;
  subject: string;
  lastSentAt: string; // Date ISO côté JSON
  updatedCount: number;
  recipientsCount: number;
  subGroupIds: string[];
  notFoundSubGroupIds: string[];
};

export type BulkSyncContactsDto = {
  emails: string[];
};

export type BulkSyncResult = {
  listId: number;
  total: number;
  success: number;
  failed: number;
  chunkSize: number;
};

export type ResyncAllResult = {
  subGroups: number;
  results: BulkSyncResult[];
};

/**
 * Nouveau modèle de campagne stocké en DB (EmailSend)
 */
export type EmailSendSubGroup = {
  subGroupId: string;
  subGroupName: string;
};

export type EmailSendGroup = {
  groupId: string;
  groupName: string;
  subGroups: EmailSendSubGroup[];
};

export type EmailSendSource = "BREVO" | "MANUAL";

export type EmailSend = {
  id: string;

  // ✅ devient optionnel (MANUAL n'a pas forcément de brevoCampaignId)
  brevoCampaignId?: string | null;

  templateId: number;
  name?: string | null;
  subject: string;
  status: string;

  // ✅ NEW
  source?: EmailSendSource;
  note?: string | null;

  affected: EmailSendGroup[];
  affectedGroupIds: string[];
  affectedSubGroupIds: string[];

  recipientsCount?: number | null;

  listIds: number[];
  tempListId?: number | null;

  scheduledAt?: string | null;

  createdAt: string;
  updatedAt: string;

  sentAt?: string | null;
  deliveredAt?: string | null;
  openedAt?: string | null;
  clickedAt?: string | null;
  bouncedAt?: string | null;
  unsubscribedAt?: string | null;
};

/**
 * Réponse paginée de GET /emails/marketing/campaigns
 * (selon backend: { items, total, limit, offset })
 */
export type PaginatedEmailSends = {
  items: EmailSend[];
  total: number;
  limit: number;
  offset: number;
};

export const emailApi = createApi({
  reducerPath: "emailApi",
  tagTypes: [
    "EmailTemplates",
    "EmailCampaigns",
    "EmailSync",
    "EmailHistory",
    "EmailVerifications",
    "TransactionalEmails",
  ],
  baseQuery: baseQueryWithKeycloakRefresh,
  endpoints: (builder) => ({
    /**
     * GET /emails/marketing/templates
     */
    getEmailMarketingTemplates: builder.query<EmailTemplate[], void>({
      query: () => ({
        url: "/emails/marketing/templates",
        method: "GET",
      }),
      providesTags: (result) =>
        result
          ? [
              { type: "EmailTemplates", id: "LIST" },
              ...result.map((t) => ({
                type: "EmailTemplates" as const,
                id: t.id,
              })),
            ]
          : [{ type: "EmailTemplates", id: "LIST" }],
    }),

    /**
     * GET /emails/marketing/campaigns
     */
    getEmailMarketingCampaigns: builder.query<
      PaginatedEmailSends,
      { limit?: number; offset?: number } | void
    >({
      query: (arg) => ({
        url: "/emails/marketing/campaigns",
        method: "GET",
        params: arg ?? undefined,
      }),
      providesTags: (result) =>
        result
          ? [
              { type: "EmailCampaigns", id: "LIST" },
              ...result.items.map((c) => ({
                type: "EmailCampaigns" as const,
                id: c.id,
              })),
            ]
          : [{ type: "EmailCampaigns", id: "LIST" }],
    }),

    /**
     * GET /emails/marketing/campaigns/:id
     */
    getEmailInfo: builder.query<EmailSend, { id: string }>({
      query: ({ id }) => ({
        url: `/emails/marketing/campaigns/${id}`,
        method: "GET",
      }),
      providesTags: (_res, _err, arg) => [
        { type: "EmailCampaigns", id: arg.id },
      ],
    }),

    /**
     * POST /emails/marketing/campaigns/send
     */
    sendEmailMarketingCampaign: builder.mutation<
      SendCampaignResult,
      SendCampaignDto
    >({
      query: (body) => ({
        url: "/emails/marketing/campaigns/send",
        method: "POST",
        body,
      }),
      invalidatesTags: [
        { type: "EmailHistory", id: "LIST" },
        { type: "EmailSync", id: "ANY" },
        { type: "EmailCampaigns", id: "LIST" },
        { type: "EmailVerifications", id: "LIST" },
      ],
    }),

    /** GET /emails/transactional/templates : templates tagués « transactionnel ». */
    getTransactionalTemplates: builder.query<EmailTemplate[], void>({
      query: () => ({ url: "/emails/transactional/templates", method: "GET" }),
    }),

    /** POST /emails/transactional/preview : aucun envoi, aucun appel Bouncer. */
    previewTransactionalEmail: builder.mutation<
      TransactionalEmailPreview,
      TransactionalEmailDto
    >({
      query: (body) => ({
        url: "/emails/transactional/preview",
        method: "POST",
        body,
      }),
    }),

    /** POST /emails/transactional/send */
    sendTransactionalEmail: builder.mutation<
      TransactionalEmail,
      TransactionalEmailDto
    >({
      query: (body) => ({
        url: "/emails/transactional/send",
        method: "POST",
        body,
      }),
      invalidatesTags: [{ type: "TransactionalEmails", id: "LIST" }],
    }),

    /** GET /emails/transactional : historique, plus récents d'abord. */
    getTransactionalEmails: builder.query<
      { items: TransactionalEmail[]; total: number },
      { limit?: number; offset?: number } | void
    >({
      query: (arg) => ({
        url: "/emails/transactional",
        method: "GET",
        params: arg ?? undefined,
      }),
      providesTags: [{ type: "TransactionalEmails", id: "LIST" }],
    }),

    /** POST /emails/bouncer/verify/preview : aucun appel payant. */
    previewEmailVerification: builder.mutation<
      VerifyEmailsPreview,
      VerifyEmailsDto
    >({
      query: (body) => ({
        url: "/emails/bouncer/verify/preview",
        method: "POST",
        body,
      }),
    }),

    /** POST /emails/bouncer/verify : lance la vérification Bouncer. */
    startEmailVerification: builder.mutation<
      VerifyEmailsCounts & { verificationId: string },
      VerifyEmailsDto
    >({
      query: (body) => ({
        url: "/emails/bouncer/verify",
        method: "POST",
        body,
      }),
      invalidatesTags: [{ type: "EmailVerifications", id: "LIST" }],
    }),

    /** GET /emails/bouncer/verifications (kind absent : toutes) : vérifications seules récentes. */
    getEmailVerifications: builder.query<
      EmailVerification[],
      { limit?: number; kind?: EmailVerificationKind } | void
    >({
      query: (arg) => ({
        url: "/emails/bouncer/verifications",
        method: "GET",
        params: arg ?? undefined,
      }),
      providesTags: [{ type: "EmailVerifications", id: "LIST" }],
    }),

    /**
     * ✅ NEW: POST /emails/marketing/campaigns/mark-sent
     */
    markEmailMarketingCampaignAsSent: builder.mutation<
      MarkCampaignAsSentResult,
      MarkCampaignAsSentDto
    >({
      query: (body) => ({
        url: "/emails/marketing/campaigns/mark-sent",
        method: "POST",
        body,
      }),
      invalidatesTags: [
        { type: "EmailHistory", id: "LIST" },
        { type: "EmailSync", id: "ANY" },
        { type: "EmailCampaigns", id: "LIST" },
      ],
    }),

    /**
     * POST /emails/marketing/sub-groups/:id/ensure-list
     */
    ensureMarketingListForSubGroup: builder.mutation<
      number,
      { subGroupId: string }
    >({
      query: ({ subGroupId }) => ({
        url: `/emails/marketing/sub-groups/${subGroupId}/ensure-list`,
        method: "POST",
      }),
      invalidatesTags: [{ type: "EmailSync", id: "ANY" }],
    }),

    /**
     * POST /emails/marketing/sub-groups/:id/resync
     */
    resyncMarketingSubGroup: builder.mutation<
      BulkSyncResult,
      { subGroupId: string }
    >({
      query: ({ subGroupId }) => ({
        url: `/emails/marketing/sub-groups/${subGroupId}/resync`,
        method: "POST",
      }),
      invalidatesTags: [{ type: "EmailSync", id: "ANY" }],
    }),

    /**
     * POST /emails/marketing/resync
     */
    resyncMarketingAllSubGroups: builder.mutation<ResyncAllResult, void>({
      query: () => ({
        url: "/emails/marketing/resync",
        method: "POST",
      }),
      invalidatesTags: [{ type: "EmailSync", id: "ANY" }],
    }),

    /**
     * POST /emails/marketing/sub-groups/:id/contacts/bulk-sync
     */
    bulkSyncContactsToSubGroupList: builder.mutation<
      BulkSyncResult,
      { subGroupId: string; data: BulkSyncContactsDto }
    >({
      query: ({ subGroupId, data }) => ({
        url: `/emails/marketing/sub-groups/${subGroupId}/contacts/bulk-sync`,
        method: "POST",
        body: data,
      }),
      invalidatesTags: [
        { type: "EmailSync", id: "ANY" },
        { type: "EmailHistory", id: "LIST" },
      ],
    }),

    /**
     * GET /emails/contacts/:contactId
     */
    getContactEmails: builder.query<EmailSend[], { contactId: string }>({
      query: ({ contactId }) => ({
        url: `/emails/contacts/${contactId}`,
        method: "GET",
      }),
      providesTags: (_res, _err, arg) => [
        { type: "EmailHistory", id: "ANY" },
        { type: "EmailHistory", id: arg.contactId },
      ],
    }),
  }),
});

export const {
  useGetEmailMarketingTemplatesQuery,
  useGetEmailMarketingCampaignsQuery,
  useGetEmailInfoQuery,
  useSendEmailMarketingCampaignMutation,
  useMarkEmailMarketingCampaignAsSentMutation,
  useEnsureMarketingListForSubGroupMutation,
  useResyncMarketingSubGroupMutation,
  useResyncMarketingAllSubGroupsMutation,
  useBulkSyncContactsToSubGroupListMutation,
  useGetContactEmailsQuery,
  usePreviewEmailVerificationMutation,
  useStartEmailVerificationMutation,
  useGetEmailVerificationsQuery,
  useGetTransactionalTemplatesQuery,
  usePreviewTransactionalEmailMutation,
  useSendTransactionalEmailMutation,
  useGetTransactionalEmailsQuery,
} = emailApi;
