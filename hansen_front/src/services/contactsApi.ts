import { createApi } from "@reduxjs/toolkit/query/react";
import { baseQueryWithKeycloakRefresh } from "./baseQueryWithKeycloak";
import { SelectOption } from "@/components/ui/select.types";

export enum Status {
  NO_EXCHANGE = "NO_EXCHANGE",
  MET = "MET",
  INTEREST = "INTEREST",
  CLIENT = "CLIENT",
  UNDESIRABLE = "UNDESIRABLE",
  TO_VERIFY = "TO_VERIFY",
}

export const CONTACT_STATUS_LABEL: Record<Status, string> = {
  [Status.NO_EXCHANGE]: "Pas d'échange",
  [Status.MET]: "Rencontré",
  [Status.INTEREST]: "Intérêt",
  [Status.CLIENT]: "Client",
  [Status.UNDESIRABLE]: "Indésirable",
  [Status.TO_VERIFY]: "A vérifier",
};

export const contactStatusOptions: SelectOption<Status>[] = Object.values(
  Status
).map((value) => ({
  value,
  label: CONTACT_STATUS_LABEL[value],
}));

export enum ContactEmailStatus {
  PAS_D_ENVOI = "PAS_D_ENVOI",
  TENTATIVE_ENVOI = "TENTATIVE_ENVOI",
  DELIVRABLE = "DELIVRABLE",
  SOFT_BOUNCE = "SOFT_BOUNCE",
  HARD_BOUNCE = "HARD_BOUNCE",
  UNSUBSCRIBED = "UNSUBSCRIBED",
  SPAM = "SPAM",
}

export const CONTACT_EMAIL_STATUS_LABEL: Record<ContactEmailStatus, string> = {
  [ContactEmailStatus.PAS_D_ENVOI]: "Pas d'envoi",
  [ContactEmailStatus.TENTATIVE_ENVOI]: "Tentative d'envoi",
  [ContactEmailStatus.DELIVRABLE]: "Délivrable",
  [ContactEmailStatus.SOFT_BOUNCE]: "Soft bounce",
  [ContactEmailStatus.HARD_BOUNCE]: "Hard bounce",
  [ContactEmailStatus.UNSUBSCRIBED]: "Désinscrit",
  [ContactEmailStatus.SPAM]: "Spam",
};

/** Mode Call : résultat du dernier appel (vide = null par défaut). */
export enum CallOutcome {
  NO_FOLLOW_UP = "NO_FOLLOW_UP",
  MEETING = "MEETING",
  PROJECT = "PROJECT",
  MAIL_RAP = "MAIL_RAP",
  MAIL_RAP_HM = "MAIL_RAP_HM",
  MAIL_HM = "MAIL_HM",
}

export const CALL_OUTCOME_LABEL: Record<CallOutcome, string> = {
  [CallOutcome.NO_FOLLOW_UP]: "Aucune suite",
  [CallOutcome.MEETING]: "RDV",
  [CallOutcome.PROJECT]: "Projet",
  [CallOutcome.MAIL_RAP]: "Mail RAP",
  [CallOutcome.MAIL_RAP_HM]: "Mail RAP-HM",
  [CallOutcome.MAIL_HM]: "Mail HM",
};

/** Dans l'ordre demandé par le client. */
export const callOutcomeOptions: SelectOption<CallOutcome>[] = Object.values(
  CallOutcome
).map((value) => ({ value, label: CALL_OUTCOME_LABEL[value] }));

/** Mode Call : filtre de la colonne Note (vide = absente, null ou ""). */
export enum NoteFilter {
  EMPTY = "EMPTY",
  FILLED = "FILLED",
}

export const NOTE_FILTER_LABEL: Record<NoteFilter, string> = {
  [NoteFilter.EMPTY]: "Note vide",
  [NoteFilter.FILLED]: "Note remplie",
};

export const noteFilterOptions: SelectOption<NoteFilter>[] = Object.values(
  NoteFilter
).map((value) => ({ value, label: NOTE_FILTER_LABEL[value] }));

/** Résultat de la vérification Bouncer (avant envoi de campagne). */
export enum BouncerStatus {
  DELIVERABLE = "DELIVERABLE",
  RISKY = "RISKY",
  UNDELIVERABLE = "UNDELIVERABLE",
  UNKNOWN = "UNKNOWN",
}

export const BOUNCER_STATUS_LABEL: Record<BouncerStatus, string> = {
  [BouncerStatus.DELIVERABLE]: "Valide",
  [BouncerStatus.RISKY]: "Risqué",
  [BouncerStatus.UNDELIVERABLE]: "Invalide",
  [BouncerStatus.UNKNOWN]: "Inconnu",
};

/** Filtre « Bouncer Verif » : un statut, ou jamais vérifié. */
export const BOUNCER_NEVER_CHECKED = "NONE" as const;
export type BouncerStatusFilter = BouncerStatus | typeof BOUNCER_NEVER_CHECKED;

export const bouncerStatusFilterOptions: SelectOption<BouncerStatusFilter>[] = [
  ...Object.values(BouncerStatus).map((value) => ({
    value,
    label: BOUNCER_STATUS_LABEL[value],
  })),
  { value: BOUNCER_NEVER_CHECKED, label: "Jamais vérifié" },
];

/** Codes de raison du serveur (src/bouncer/bouncer-rules.ts). */
const BOUNCER_REASON_LABEL: Record<string, string> = {
  accepted_email: "Adresse confirmée",
  invalid_email: "Syntaxe invalide",
  invalid_domain: "Domaine inexistant",
  rejected_email: "Adresse rejetée",
  accept_all: "Catch-all (accepte tout)",
  full_mailbox: "Boîte pleine",
  disposable: "Adresse jetable",
  low_deliverability: "Délivrabilité faible",
  toxic: "Adresse toxique",
  timeout: "Délai dépassé",
  unsupported: "Fournisseur non pris en charge",
  unknown: "Réponse inconnue",
  dns_error: "Erreur DNS",
  unavailable_smtp: "Serveur mail injoignable",
};

export function getBouncerReasonLabel(reason?: string | null): string {
  if (!reason) return "";
  return BOUNCER_REASON_LABEL[reason] ?? reason;
}

/** Raisons qui excluent l'adresse des envois (en plus de « Invalide »). */
export const BOUNCER_EXCLUDING_REASONS = new Set([
  "full_mailbox",
  "disposable",
  "toxic",
]);

export type Contact = {
  id: string;
  firstName: string;
  lastName: string;
  function: string;
  status: Status;

  emailStatus: ContactEmailStatus;
  emailStatusReason?: string | null;
  emailStatusUpdatedAt?: string | null;

  email: string;
  phoneNumber: string[];
  lastContact: string;
  lastEmail: string;
  groupId: string;
  subGroupId: string;
  /** Champ calculé serveur (tri « Date de contact »), lecture seule. */
  lastContactDate?: string | null;

  // --- Mode Call ---
  /** Dates d'appel "AAAA-MM-JJ", de la plus récente à la plus ancienne. */
  callDates?: string[];
  /** Champ calculé serveur (tri « Dernier appel »), lecture seule. */
  lastCallDate?: string | null;
  callOutcome?: CallOutcome | null;
  callNote?: string | null;

  // --- Vérification Bouncer (lecture seule) ---
  bouncerStatus?: BouncerStatus | null;
  bouncerReason?: string | null;
  bouncerCheckedAt?: string | null;

  createdAt?: string;
  updatedAt?: string;
};

/** Colonnes triables côté serveur (liste blanche de GET /contacts/page). */
export type ContactSortField =
  | "lastName"
  | "firstName"
  | "email"
  | "function"
  | "phoneNumberFirst"
  | "lastEmail"
  | "lastContact"
  | "lastCall";

/** Filtres + recherche par colonne (GET /contacts/page et GET /contacts/ids). */
export type ContactsFilterArgs = {
  groupId?: string;
  subGroupId?: string;
  status?: Status;
  emailStatus?: ContactEmailStatus;
  callOutcome?: CallOutcome;
  callNote?: NoteFilter;
  bouncerStatus?: BouncerStatusFilter;
  lastName?: string;
  firstName?: string;
  function?: string;
  email?: string;
  emailStatusReason?: string;
  lastEmail?: string;
  phoneNumberFirst?: string;
};

export type ContactsPageArgs = ContactsFilterArgs & {
  /** 1-based */
  page: number;
  pageSize: number;
  sortField?: ContactSortField;
  sortDir?: "asc" | "desc";
};

export type ContactsPage = {
  items: Contact[];
  total: number;
};

export type CreateContactDto = {
  firstName: string;
  lastName: string;
  function: string;
  status: Status;
  email: string;
  phoneNumber: string[];
  lastContact: string;
  lastEmail: string;
  groupId: string;
  subGroupId: string;

  // Mode Call (optionnels)
  callDates?: string[];
  callOutcome?: CallOutcome | null;
  callNote?: string | null;
};

export type UpdateContactDto = Partial<CreateContactDto>;

export type BulkDeleteContactsDto = {
  ids: string[];
};

export type BulkDeleteContactsResult = {
  requestedCount: number;
  foundCount: number;
  deletedCount: number;
  notFoundIds: string[];
};

export type BulkUpdateEmailsDto = {
  ids: string[];
  domain: string;
  extension: string;
  pattern: string;
};

export type BulkUpdateEmailsItemResult = {
  id: string;
  oldEmail: string;
  newEmail: string;
  updated: boolean;
  reason?: string | null;
};

export type BulkUpdateEmailsResult = {
  requestedCount: number;
  foundCount: number;
  updatedCount: number;
  unchangedCount: number;
  invalidCount: number;
  conflictCount: number;
  errorCount: number;
  notFoundIds: string[];
  items: BulkUpdateEmailsItemResult[];
};

/** 409 « email déjà utilisé » : id du contact qui possède l'email (ou null). */
export type EmailConflict = { existingContactId: string | null };

/** Reconnaît le 409 renvoyé par POST / PATCH /contacts, sinon null. */
export function getEmailConflict(err: unknown): EmailConflict | null {
  const e = err as { status?: unknown; data?: any } | null;
  if (e?.status !== 409) return null;
  const id = e.data?.existingContactId;
  return { existingContactId: typeof id === "string" ? id : null };
}

/**
 * Enlève tout champ "non DTO" si jamais il est présent par erreur.
 * (utile si tu passes un objet Contact complet au lieu d'un DTO)
 */
function sanitizeContactPayload<T extends Record<string, any>>(data: T) {
  const {
    id,
    createdAt,
    updatedAt,
    emailStatus,
    emailStatusReason,
    emailStatusUpdatedAt,
    // Champs calculés serveur : refusés par la validation (forbidNonWhitelisted).
    lastContactDate,
    lastCallDate,
    search,
    // Vérification Bouncer : écrite uniquement par le serveur.
    bouncerStatus,
    bouncerReason,
    bouncerCheckedAt,
    ...rest
  } = data;

  return rest;
}

/** Retire les paramètres vides : le serveur ne reçoit que les filtres actifs. */
function compactParams<T extends Record<string, unknown>>(params: T) {
  return Object.fromEntries(
    Object.entries(params).filter(
      ([, v]) => v !== undefined && v !== null && String(v).trim() !== ""
    )
  ) as Partial<T>;
}

export const contactsApi = createApi({
  reducerPath: "contactsApi",
  tagTypes: ["Contacts", "EmailHistory"],
  baseQuery: baseQueryWithKeycloakRefresh,
  endpoints: (builder) => ({
    getContacts: builder.query<
      Contact[],
      { groupId?: string; subGroupId?: string; status?: string } | void
    >({
      query: (arg) => ({
        url: "/contacts",
        method: "GET",
        params: arg ?? undefined,
      }),
      providesTags: (result) =>
        result
          ? [
              { type: "Contacts", id: "LIST" },
              ...result.map((c) => ({ type: "Contacts" as const, id: c.id })),
            ]
          : [{ type: "Contacts", id: "LIST" }],
    }),

    /** Une page de contacts (pagination, tri, filtres et recherche côté serveur). */
    getContactsPage: builder.query<ContactsPage, ContactsPageArgs>({
      query: (arg) => ({
        url: "/contacts/page",
        method: "GET",
        params: compactParams(arg),
      }),
      // Tag LIST : invalidé par create / update / delete / bulk -> refetch de la page.
      providesTags: (result) =>
        result
          ? [
              { type: "Contacts", id: "LIST" },
              ...result.items.map((c) => ({
                type: "Contacts" as const,
                id: c.id,
              })),
            ]
          : [{ type: "Contacts", id: "LIST" }],
    }),

    /** Ids de tous les contacts filtrés (« tout sélectionner (filtrés) »). */
    getContactIds: builder.query<string[], ContactsFilterArgs>({
      query: (arg) => ({
        url: "/contacts/ids",
        method: "GET",
        params: compactParams(arg),
      }),
      providesTags: [{ type: "Contacts", id: "LIST" }],
    }),

    getContactById: builder.query<Contact, { id: string }>({
      query: ({ id }) => ({
        url: `/contacts/${id}`,
        method: "GET",
      }),
      providesTags: (_res, _err, arg) => [{ type: "Contacts", id: arg.id }],
    }),

    createContact: builder.mutation<Contact, CreateContactDto>({
      query: (body) => ({
        url: "/contacts",
        method: "POST",
        body: sanitizeContactPayload(body),
      }),
      invalidatesTags: [{ type: "Contacts", id: "LIST" }],
    }),

    updateContact: builder.mutation<
      Contact,
      { id: string; data: UpdateContactDto }
    >({
      query: ({ id, data }) => ({
        url: `/contacts/${id}`,
        method: "PATCH",
        body: sanitizeContactPayload(data),
      }),
      invalidatesTags: (_res, _err, arg) => [
        { type: "Contacts", id: "LIST" },
        { type: "Contacts", id: arg.id },
      ],
    }),

    updateContactInline: builder.mutation<
      Contact,
      { id: string; data: UpdateContactDto }
    >({
      query: ({ id, data }) => ({
        url: `/contacts/${id}`,
        method: "PATCH",
        body: sanitizeContactPayload(data),
      }),
      // Pas d'invalidation (évite de recharger la grille pendant la saisie),
      // mais on patche les pages en cache avec le contact renvoyé par le serveur :
      // sinon, revenir sur une page déjà visitée afficherait l'ancienne valeur.
      async onQueryStarted(_arg, api) {
        await patchCachedContact(api);
      },
    }),

    /** Mode Call (bouton téléphone) : ajoute la date du jour aux appels. */
    addContactCall: builder.mutation<Contact, { id: string }>({
      query: ({ id }) => ({
        url: `/contacts/${id}/calls`,
        method: "POST",
      }),
      // Même principe que updateContactInline : pas de rechargement de la grille.
      async onQueryStarted(_arg, api) {
        await patchCachedContact(api);
      },
    }),

    deleteContact: builder.mutation<Contact, { id: string }>({
      query: ({ id }) => ({
        url: `/contacts/${id}`,
        method: "DELETE",
      }),
      invalidatesTags: (_res, _err, arg) => [
        { type: "Contacts", id: "LIST" },
        { type: "Contacts", id: arg.id },
      ],
    }),

    bulkDeleteContacts: builder.mutation<
      BulkDeleteContactsResult,
      BulkDeleteContactsDto
    >({
      query: (body) => ({
        url: "/contacts/bulk-delete",
        method: "POST",
        body,
      }),
      invalidatesTags: (_res, _err, arg) => [
        { type: "Contacts", id: "LIST" },
        ...(arg.ids ?? []).map((id) => ({ type: "Contacts" as const, id })),
      ],
    }),

    bulkUpdateEmails: builder.mutation<
      BulkUpdateEmailsResult,
      BulkUpdateEmailsDto
    >({
      query: (body) => ({
        url: "/contacts/bulk-update-emails",
        method: "POST",
        body,
      }),
      invalidatesTags: (_res, _err, arg) => [
        { type: "Contacts", id: "LIST" },
        ...(arg.ids ?? []).map((id) => ({ type: "Contacts" as const, id })),
      ],
    }),
  }),
});

/**
 * Après une mutation qui renvoie le contact à jour : remplace ce contact dans
 * les pages (getContactsPage) et la fiche (getContactById) en cache.
 */
async function patchCachedContact(api: {
  dispatch: (action: any) => unknown;
  getState: () => any;
  queryFulfilled: Promise<{ data: Contact }>;
}) {
  let updated: Contact;
  try {
    ({ data: updated } = await api.queryFulfilled);
  } catch {
    return;
  }

  const entries = contactsApi.util.selectInvalidatedBy(api.getState(), [
    { type: "Contacts", id: updated.id },
  ]);

  for (const { endpointName, originalArgs } of entries) {
    if (endpointName === "getContactsPage") {
      api.dispatch(
        contactsApi.util.updateQueryData(
          "getContactsPage",
          originalArgs,
          (draft) => {
            const i = draft.items.findIndex((c) => c.id === updated.id);
            if (i >= 0) draft.items[i] = updated;
          }
        )
      );
    } else if (endpointName === "getContactById") {
      api.dispatch(
        contactsApi.util.updateQueryData(
          "getContactById",
          originalArgs,
          () => updated
        )
      );
    }
  }
}

export const {
  useAddContactCallMutation,
  useGetContactsQuery,
  useGetContactsPageQuery,
  useLazyGetContactIdsQuery,
  useGetContactByIdQuery,
  useCreateContactMutation,
  useUpdateContactMutation,
  useUpdateContactInlineMutation,
  useDeleteContactMutation,
  useBulkDeleteContactsMutation,
  useBulkUpdateEmailsMutation,
} = contactsApi;
