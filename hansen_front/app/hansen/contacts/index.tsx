import {
  EmailTemplateOption,
  MultiSelectionOptions,
} from "@/components/contacts/MultiSelectionOptions";
import { skipToken } from "@reduxjs/toolkit/query";
import { ContactInfos } from "@/components/grid/ContactInfos";
import { Grid, GridColumnDef } from "@/components/grid/Grid";
import { Select } from "@/components/ui/Select";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { CallDatesCell } from "@/components/contacts/CallDatesCell";
import { NoteCell } from "@/components/contacts/NoteCell";
import { TransactionalEmailDialog } from "@/components/emails/TransactionalEmailDialog";
import { formatPhoneDisplay } from "@/utils/phone";
import { withNoteDate } from "@/utils/callNote";
import type { SelectOption } from "@/components/ui/select.types";
import { useThemeColor } from "@/hooks/use-theme-color";
import {
  BulkUpdateEmailsResult,
  Contact,
  ContactEmailStatus,
  ContactsFilterArgs,
  ContactsPageArgs,
  ContactSortField,
  contactsApi,
  CONTACT_EMAIL_STATUS_LABEL,
  CONTACT_STATUS_LABEL,
  contactStatusOptions,
  CALL_OUTCOME_LABEL,
  CallOutcome,
  callOutcomeOptions,
  EmailConflict,
  getEmailConflict,
  NOTE_FILTER_LABEL,
  BOUNCER_EXCLUDING_REASONS,
  BOUNCER_NEVER_CHECKED,
  BOUNCER_STATUS_LABEL,
  BouncerStatus,
  type BouncerStatusFilter,
  bouncerStatusFilterOptions,
  getBouncerReasonLabel,
  NoteFilter,
  noteFilterOptions,
  Status,
  useAddContactCallMutation,
  useBulkDeleteContactsMutation,
  useBulkUpdateEmailsMutation,
  useDeleteContactMutation,
  useGetContactsPageQuery,
  useLazyGetContactIdsQuery,
  useUpdateContactInlineMutation,
} from "@/services/contactsApi";
import type { PaginationState, SortingState } from "@tanstack/react-table";
import { useGetEmailAddressTemplatesQuery } from "@/services/emailAddressTemplatesApi";
import { useGetGroupsQuery } from "@/services/groupsApi";
import { useGetMeQuery } from "@/services/usersApi";
import { Ionicons } from "@expo/vector-icons";
import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ActivityIndicator,
  Alert,
  Dimensions,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";

// En édition, le panneau garde l'objet contact : il ne dépend plus de la page
// chargée (le contact peut changer de page après un tri / une modification).
type PanelState =
  | { type: "create" }
  | { type: "edit"; contact: Contact }
  | null;

/** Nombre de contacts par page (envoyé à GET /contacts/page). */
const PAGE_SIZE = 10;
/** Délai avant d'envoyer la recherche par colonne au serveur. */
const SEARCH_DEBOUNCE_MS = 300;

// --- Mode de la grille : Normal (colonnes historiques) ou Call (appels) ---
type GridMode = "normal" | "call";
const GRID_MODE_STORAGE_KEY = "hansen.contacts.gridMode";

/** Colonnes triables (côté serveur) de chaque mode. */
const SORTABLE_COLUMNS: Record<GridMode, readonly ContactSortField[]> = {
  normal: [
    "lastName",
    "firstName",
    "email",
    "function",
    "phoneNumberFirst",
    "lastEmail",
    "lastContact",
  ],
  call: ["lastName", "firstName", "email", "phoneNumberFirst", "lastCall"],
};

/** Mode mémorisé par navigateur (localStorage peut être indisponible). */
function readStoredGridMode(): GridMode {
  try {
    return globalThis.localStorage?.getItem(GRID_MODE_STORAGE_KEY) === "call"
      ? "call"
      : "normal";
  } catch {
    return "normal";
  }
}

function storeGridMode(mode: GridMode) {
  try {
    globalThis.localStorage?.setItem(GRID_MODE_STORAGE_KEY, mode);
  } catch {
    // stockage indisponible : le mode n'est simplement pas mémorisé
  }
}

const getContactRowId = (contact: { id: string }) => contact.id;

/** Option « vide » de la colonne Résultat (Radix refuse une valeur ""). */
const CALL_OUTCOME_NONE = "__NONE__";

const EMPTY_CONTACTS: Contact[] = [];

function useDebouncedValue<T>(value: T, delayMs: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), delayMs);
    return () => clearTimeout(t);
  }, [value, delayMs]);
  return debounced;
}

type ContactSearchField =
  | "lastName"
  | "firstName"
  | "email"
  | "function"
  | "emailStatusReason"
  | "phoneNumberFirst"
  | "lastEmail";

type ColumnSearchState = Partial<Record<ContactSearchField, string>>;

type SearchModalState = {
  open: boolean;
  field: ContactSearchField | null;
  title: string;
  value: string;
};

function confirmDelete(params: {
  title: string;
  message: string;
}): Promise<boolean> {
  if (Platform.OS === "web") {
    // eslint-disable-next-line no-alert
    const ok = window.confirm(`${params.title}\n\n${params.message}`);
    return Promise.resolve(ok);
  }

  return new Promise((resolve) => {
    Alert.alert(params.title, params.message, [
      { text: "Annuler", style: "cancel", onPress: () => resolve(false) },
      { text: "Supprimer", style: "destructive", onPress: () => resolve(true) },
    ]);
  });
}

function showInfo(params: { title: string; message: string }) {
  if (Platform.OS === "web") {
    // eslint-disable-next-line no-alert
    window.alert(`${params.title}\n\n${params.message}`);
    return;
  }

  Alert.alert(params.title, params.message);
}

function clamp(n: number, min: number, max: number) {
  return Math.max(min, Math.min(max, n));
}

// lastContact est stocké en JJ/MM/AAAA (envois de campagne) : new Date() le
// lirait comme MM/JJ/AAAA, on le découpe donc nous-mêmes.
const FR_DATE_RE = /^(\d{2})\/(\d{2})\/(\d{4})$/;

function parseContactDate(value: unknown): Date | null {
  if (!value) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  const s = String(value).trim();
  const fr = FR_DATE_RE.exec(s);
  const d = fr ? new Date(+fr[3], +fr[2] - 1, +fr[1]) : new Date(s);
  return Number.isNaN(d.getTime()) ? null : d;
}

function HeaderSearchButton(props: {
  title: string;
  active: boolean;
  onPress: () => void;
  disabled?: boolean;
}) {
  const { title, active, onPress, disabled = false } = props;

  return (
    <View style={styles.headerSearchAnchor}>
      <Pressable
        onPress={onPress}
        disabled={disabled}
        accessibilityRole="button"
        accessibilityLabel={`Rechercher dans la colonne ${title}`}
        style={({ pressed }) => [
          styles.headerSearchBtn,
          active && styles.headerSearchBtnActive,
          (pressed || disabled) && styles.headerSearchBtnDim,
        ]}
      >
        <Ionicons
          name={active ? "search" : "search-outline"}
          size={14}
          color={active ? "#1F536E" : "#475569"}
        />
        {active ? <View style={styles.headerSearchDot} /> : null}
      </Pressable>
    </View>
  );
}

function SearchableTextHeader(props: {
  title: string;
  active: boolean;
  onPress: () => void;
  disabled?: boolean;
}) {
  return (
    <View style={styles.searchableHeader}>
      <Text style={styles.searchableHeaderText} numberOfLines={1}>
        {props.title}
      </Text>

      <HeaderSearchButton
        title={props.title}
        active={props.active}
        onPress={props.onPress}
        disabled={props.disabled}
      />
    </View>
  );
}

function StatusHeaderFilterButton(props: {
  value: Status | null;
  onChange: (value: Status | null) => void;
  disabled?: boolean;
}) {
  const { value, onChange, disabled = false } = props;

  const anchorRef = useRef<View>(null);
  const [open, setOpen] = useState(false);
  const [anchor, setAnchor] = useState<{
    x: number;
    y: number;
    width: number;
    height: number;
  } | null>(null);

  const isActive = value !== null;

  const items = useMemo(
    () => [
      { key: "ALL", label: "Tous", value: null as Status | null },
      ...contactStatusOptions.map((opt) => ({
        key: opt.value,
        label: opt.label,
        value: opt.value,
      })),
    ],
    []
  );

  const openMenu = useCallback(() => {
    if (disabled) return;

    anchorRef.current?.measureInWindow((x, y, width, height) => {
      setAnchor({ x, y, width, height });
      setOpen(true);
    });
  }, [disabled]);

  const closeMenu = useCallback(() => {
    setOpen(false);
  }, []);

  const onSelect = useCallback(
    (next: Status | null) => {
      onChange(next);
      closeMenu();
    },
    [closeMenu, onChange]
  );

  const screenWidth = Dimensions.get("window").width;
  const MENU_WIDTH = 220;

  const menuLeft = anchor
    ? clamp(
        anchor.x + anchor.width - MENU_WIDTH,
        8,
        screenWidth - MENU_WIDTH - 8
      )
    : 8;

  const menuTop = anchor ? anchor.y + anchor.height + 6 : 8;

  const currentLabel = value ? CONTACT_STATUS_LABEL[value] : "Tous";

  return (
    <View ref={anchorRef} collapsable={false} style={styles.statusFilterAnchor}>
      <Pressable
        onPress={openMenu}
        disabled={disabled}
        accessibilityRole="button"
        accessibilityLabel={`Filtrer la liste par statut. Valeur actuelle : ${currentLabel}`}
        style={({ pressed }) => [
          styles.statusFilterBtn,
          isActive && styles.statusFilterBtnActive,
          (pressed || disabled) && styles.statusFilterBtnDim,
        ]}
      >
        <Ionicons
          name={isActive ? "funnel" : "funnel-outline"}
          size={14}
          color={isActive ? "#1F536E" : "#475569"}
        />
        {isActive ? <View style={styles.statusFilterDot} /> : null}
      </Pressable>

      <Modal
        visible={open}
        transparent
        animationType="fade"
        onRequestClose={closeMenu}
      >
        <View style={styles.menuOverlayRoot}>
          <Pressable style={styles.menuOverlayBackdrop} onPress={closeMenu} />

          <View
            style={[
              styles.statusFilterMenu,
              {
                width: MENU_WIDTH,
                left: menuLeft,
                top: menuTop,
              },
            ]}
          >
            <Text style={styles.statusFilterMenuTitle}>Filtrer le statut</Text>
            <Text style={styles.statusFilterMenuSubtitle}>
              Valeur actuelle : {currentLabel}
            </Text>

            <View style={styles.statusFilterMenuDivider} />

            {items.map((item) => {
              const selected =
                item.value === null ? value === null : value === item.value;

              return (
                <Pressable
                  key={item.key}
                  onPress={() => onSelect(item.value)}
                  style={({ pressed }) => [
                    styles.statusFilterMenuItem,
                    selected && styles.statusFilterMenuItemSelected,
                    pressed && styles.statusFilterMenuItemPressed,
                  ]}
                >
                  <Text
                    style={[
                      styles.statusFilterMenuItemText,
                      selected && styles.statusFilterMenuItemTextSelected,
                    ]}
                  >
                    {item.label}
                  </Text>

                  {selected ? (
                    <Ionicons name="checkmark" size={16} color="#1F536E" />
                  ) : null}
                </Pressable>
              );
            })}
          </View>
        </View>
      </Modal>
    </View>
  );
}

function EmailStatusHeaderFilterButton(props: {
  value: ContactEmailStatus | null;
  onChange: (value: ContactEmailStatus | null) => void;
  disabled?: boolean;
}) {
  const { value, onChange, disabled = false } = props;

  const anchorRef = useRef<View>(null);
  const [open, setOpen] = useState(false);
  const [anchor, setAnchor] = useState<{
    x: number;
    y: number;
    width: number;
    height: number;
  } | null>(null);

  const isActive = value !== null;

  const items = useMemo(
    () => [
      { key: "ALL", label: "Tous", value: null as ContactEmailStatus | null },
      ...Object.values(ContactEmailStatus).map((status) => ({
        key: status,
        label: CONTACT_EMAIL_STATUS_LABEL[status],
        value: status,
      })),
    ],
    []
  );

  const openMenu = useCallback(() => {
    if (disabled) return;

    anchorRef.current?.measureInWindow((x, y, width, height) => {
      setAnchor({ x, y, width, height });
      setOpen(true);
    });
  }, [disabled]);

  const closeMenu = useCallback(() => {
    setOpen(false);
  }, []);

  const onSelect = useCallback(
    (next: ContactEmailStatus | null) => {
      onChange(next);
      closeMenu();
    },
    [closeMenu, onChange]
  );

  const screenWidth = Dimensions.get("window").width;
  const MENU_WIDTH = 240;

  const menuLeft = anchor
    ? clamp(
        anchor.x + anchor.width - MENU_WIDTH,
        8,
        screenWidth - MENU_WIDTH - 8
      )
    : 8;

  const menuTop = anchor ? anchor.y + anchor.height + 6 : 8;

  const currentLabel = value ? CONTACT_EMAIL_STATUS_LABEL[value] : "Tous";

  return (
    <View ref={anchorRef} collapsable={false} style={styles.statusFilterAnchor}>
      <Pressable
        onPress={openMenu}
        disabled={disabled}
        accessibilityRole="button"
        accessibilityLabel={`Filtrer la liste par état email. Valeur actuelle : ${currentLabel}`}
        style={({ pressed }) => [
          styles.statusFilterBtn,
          isActive && styles.statusFilterBtnActive,
          (pressed || disabled) && styles.statusFilterBtnDim,
        ]}
      >
        <Ionicons
          name={isActive ? "funnel" : "funnel-outline"}
          size={14}
          color={isActive ? "#1F536E" : "#475569"}
        />
        {isActive ? <View style={styles.statusFilterDot} /> : null}
      </Pressable>

      <Modal
        visible={open}
        transparent
        animationType="fade"
        onRequestClose={closeMenu}
      >
        <View style={styles.menuOverlayRoot}>
          <Pressable style={styles.menuOverlayBackdrop} onPress={closeMenu} />

          <View
            style={[
              styles.statusFilterMenu,
              {
                width: MENU_WIDTH,
                left: menuLeft,
                top: menuTop,
              },
            ]}
          >
            <Text style={styles.statusFilterMenuTitle}>
              {"Filtrer l'état email"}
            </Text>
            <Text style={styles.statusFilterMenuSubtitle}>
              Valeur actuelle : {currentLabel}
            </Text>

            <View style={styles.statusFilterMenuDivider} />

            {items.map((item) => {
              const selected =
                item.value === null ? value === null : value === item.value;

              return (
                <Pressable
                  key={item.key}
                  onPress={() => onSelect(item.value)}
                  style={({ pressed }) => [
                    styles.statusFilterMenuItem,
                    selected && styles.statusFilterMenuItemSelected,
                    pressed && styles.statusFilterMenuItemPressed,
                  ]}
                >
                  <Text
                    style={[
                      styles.statusFilterMenuItemText,
                      selected && styles.statusFilterMenuItemTextSelected,
                    ]}
                  >
                    {item.label}
                  </Text>

                  {selected ? (
                    <Ionicons name="checkmark" size={16} color="#1F536E" />
                  ) : null}
                </Pressable>
              );
            })}
          </View>
        </View>
      </Modal>
    </View>
  );
}

/**
 * Filtre d'en-tête sur une liste de valeurs (même rendu que les filtres
 * Statut / État email). Utilisé pour « Résultat » en mode Call.
 */
function OptionHeaderFilterButton<T extends string>(props: {
  value: T | null;
  onChange: (value: T | null) => void;
  options: { value: T; label: string }[];
  /** Ex. « le résultat » -> « Filtrer le résultat ». */
  subject: string;
  /** Libellé du choix « sans filtre » (ex. « Toutes » pour la note). */
  allLabel?: string;
  disabled?: boolean;
}) {
  const {
    value,
    onChange,
    options,
    subject,
    allLabel = "Tous",
    disabled = false,
  } = props;

  const anchorRef = useRef<View>(null);
  const [open, setOpen] = useState(false);
  const [anchor, setAnchor] = useState<{
    x: number;
    y: number;
    width: number;
    height: number;
  } | null>(null);

  const isActive = value !== null;

  const items = useMemo(
    () => [
      { key: "ALL", label: allLabel, value: null as T | null },
      ...options.map((opt) => ({
        key: opt.value,
        label: opt.label,
        value: opt.value as T | null,
      })),
    ],
    [allLabel, options]
  );

  const openMenu = useCallback(() => {
    if (disabled) return;
    anchorRef.current?.measureInWindow((x, y, width, height) => {
      setAnchor({ x, y, width, height });
      setOpen(true);
    });
  }, [disabled]);

  const closeMenu = useCallback(() => setOpen(false), []);

  const screenWidth = Dimensions.get("window").width;
  const MENU_WIDTH = 240;
  const menuLeft = anchor
    ? clamp(anchor.x + anchor.width - MENU_WIDTH, 8, screenWidth - MENU_WIDTH - 8)
    : 8;
  const menuTop = anchor ? anchor.y + anchor.height + 6 : 8;

  const currentLabel =
    options.find((opt) => opt.value === value)?.label ?? allLabel;

  return (
    <View ref={anchorRef} collapsable={false} style={styles.statusFilterAnchor}>
      <Pressable
        onPress={openMenu}
        disabled={disabled}
        accessibilityRole="button"
        accessibilityLabel={`Filtrer ${subject}. Valeur actuelle : ${currentLabel}`}
        style={({ pressed }) => [
          styles.statusFilterBtn,
          isActive && styles.statusFilterBtnActive,
          (pressed || disabled) && styles.statusFilterBtnDim,
        ]}
      >
        <Ionicons
          name={isActive ? "funnel" : "funnel-outline"}
          size={14}
          color={isActive ? "#1F536E" : "#475569"}
        />
        {isActive ? <View style={styles.statusFilterDot} /> : null}
      </Pressable>

      <Modal
        visible={open}
        transparent
        animationType="fade"
        onRequestClose={closeMenu}
      >
        <View style={styles.menuOverlayRoot}>
          <Pressable style={styles.menuOverlayBackdrop} onPress={closeMenu} />

          <View
            style={[
              styles.statusFilterMenu,
              { width: MENU_WIDTH, left: menuLeft, top: menuTop },
            ]}
          >
            <Text style={styles.statusFilterMenuTitle}>Filtrer {subject}</Text>
            <Text style={styles.statusFilterMenuSubtitle}>
              Valeur actuelle : {currentLabel}
            </Text>

            <View style={styles.statusFilterMenuDivider} />

            {items.map((item) => {
              const selected =
                item.value === null ? value === null : value === item.value;

              return (
                <Pressable
                  key={item.key}
                  onPress={() => {
                    onChange(item.value);
                    closeMenu();
                  }}
                  style={({ pressed }) => [
                    styles.statusFilterMenuItem,
                    selected && styles.statusFilterMenuItemSelected,
                    pressed && styles.statusFilterMenuItemPressed,
                  ]}
                >
                  <Text
                    style={[
                      styles.statusFilterMenuItemText,
                      selected && styles.statusFilterMenuItemTextSelected,
                    ]}
                  >
                    {item.label}
                  </Text>

                  {selected ? (
                    <Ionicons name="checkmark" size={16} color="#1F536E" />
                  ) : null}
                </Pressable>
              );
            })}
          </View>
        </View>
      </Modal>
    </View>
  );
}

function buildBulkUpdateSummary(result: BulkUpdateEmailsResult) {
  const lines = [
    `Demandés : ${result.requestedCount}`,
    `Trouvés : ${result.foundCount}`,
    `Mis à jour : ${result.updatedCount}`,
  ];

  if (result.unchangedCount > 0)
    lines.push(`Inchangés : ${result.unchangedCount}`);
  if (result.invalidCount > 0) lines.push(`Invalides : ${result.invalidCount}`);
  if (result.conflictCount > 0)
    lines.push(`Conflits : ${result.conflictCount}`);
  if (result.errorCount > 0) lines.push(`Erreurs : ${result.errorCount}`);
  if (result.notFoundIds.length > 0) {
    lines.push(`Introuvables : ${result.notFoundIds.length}`);
  }

  return lines.join("\n");
}

export default function ContactsScreen() {
  const backgroundLight = useThemeColor({}, "backgroundLight");
  const border = useThemeColor({ dark: "#1F2937" }, "text");

  const { data: groups = [], isLoading: groupsLoading } = useGetGroupsQuery();
  const { data: emailAddressTemplates = [], isLoading: emailTemplatesLoading } =
    useGetEmailAddressTemplatesQuery({ activeOnly: true });

  const [groupId, setGroupId] = useState<string | null>(null);
  const [subGroupId, setSubGroupId] = useState<string | null>(null);
  // Passe à true une fois le groupe initial choisi : évite de charger toute la
  // base au démarrage. Ensuite, groupId === null signifie « toute la base ».
  const [groupsReady, setGroupsReady] = useState(false);
  const [statusFilter, setStatusFilter] = useState<Status | null>(null);
  const [emailStatusFilter, setEmailStatusFilter] =
    useState<ContactEmailStatus | null>(null);
  const [callOutcomeFilter, setCallOutcomeFilter] =
    useState<CallOutcome | null>(null);
  const [noteFilter, setNoteFilter] = useState<NoteFilter | null>(null);
  const [bouncerFilter, setBouncerFilter] =
    useState<BouncerStatusFilter | null>(null);
  const [gridMode, setGridModeState] = useState<GridMode>(readStoredGridMode);
  const [columnSearch, setColumnSearch] = useState<ColumnSearchState>({});
  const [searchModal, setSearchModal] = useState<SearchModalState>({
    open: false,
    field: null,
    title: "",
    value: "",
  });
  const [panel, setPanel] = useState<PanelState>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());

  const [sorting, setSorting] = useState<SortingState>([]);
  const debouncedColumnSearch = useDebouncedValue(
    columnSearch,
    SEARCH_DEBOUNCE_MS
  );

  // Filtres + recherche envoyés au serveur. Sans groupe : toute la base.
  // (null tant que le groupe initial n'est pas choisi)
  const filterArgs = useMemo<ContactsFilterArgs | null>(() => {
    if (!groupsReady) return null;
    return {
      groupId: groupId ?? undefined,
      subGroupId: subGroupId ?? undefined,
      status: statusFilter ?? undefined,
      emailStatus: emailStatusFilter ?? undefined,
      callOutcome: callOutcomeFilter ?? undefined,
      callNote: noteFilter ?? undefined,
      bouncerStatus: bouncerFilter ?? undefined,
      ...debouncedColumnSearch,
    };
  }, [
    groupsReady,
    groupId,
    subGroupId,
    statusFilter,
    emailStatusFilter,
    callOutcomeFilter,
    noteFilter,
    bouncerFilter,
    debouncedColumnSearch,
  ]);
  const filterKey = useMemo(
    () => JSON.stringify({ filterArgs, sorting }),
    [filterArgs, sorting]
  );

  // Page courante liée à la clé filtres + tri : si la clé change, on repart de la
  // page 1 dès ce rendu (pas de requête parasite sur l'ancienne page).
  const [pageState, setPageState] = useState({ key: filterKey, pageIndex: 0 });
  const pageIndex = pageState.key === filterKey ? pageState.pageIndex : 0;

  const pagination = useMemo<PaginationState>(
    () => ({ pageIndex, pageSize: PAGE_SIZE }),
    [pageIndex]
  );

  const onPaginationChange = useCallback(
    (next: PaginationState) => {
      setPageState({ key: filterKey, pageIndex: next.pageIndex });
    },
    [filterKey]
  );

  const pageArgs = useMemo<ContactsPageArgs | null>(() => {
    if (!filterArgs) return null;
    const sort = sorting[0];
    return {
      ...filterArgs,
      page: pageIndex + 1,
      pageSize: PAGE_SIZE,
      ...(sort
        ? {
            sortField: sort.id as ContactSortField,
            sortDir: sort.desc ? "desc" : "asc",
          }
        : {}),
    };
  }, [filterArgs, sorting, pageIndex]);

  const {
    data: pageData,
    currentData: currentPageData,
    refetch: refetchContacts,
    isFetching: contactsFetching,
  } = useGetContactsPageQuery(pageArgs ?? skipToken, {
    // Toujours redemander au serveur quand filtre / tri / page changent : une
    // page en cache (60 s) peut être périmée après une modification en ligne
    // (ex. note ajoutée, puis filtre « Note remplie » encore vide).
    refetchOnMountOrArgChange: true,
  });

  // `data` garde la page précédente pendant le chargement (pas de grille vide).
  const contacts = pageData?.items ?? EMPTY_CONTACTS;
  const total = pageData?.total ?? 0;

  // Page hors bornes (ex. suppression du dernier contact de la dernière page).
  useEffect(() => {
    if (!currentPageData) return;
    const lastPageIndex = Math.max(
      0,
      Math.ceil(currentPageData.total / PAGE_SIZE) - 1
    );
    if (pageIndex > lastPageIndex) {
      setPageState({ key: filterKey, pageIndex: lastPageIndex });
    }
  }, [currentPageData, pageIndex, filterKey]);

  // Préchargement de la page suivante.
  const prefetchPage = contactsApi.usePrefetch("getContactsPage");
  useEffect(() => {
    if (!pageArgs || !currentPageData) return;
    if ((pageIndex + 1) * PAGE_SIZE >= currentPageData.total) return;
    prefetchPage({ ...pageArgs, page: pageArgs.page + 1 });
  }, [pageArgs, currentPageData, pageIndex, prefetchPage]);

  // « Tout sélectionner (filtrés) » : ids récupérés à la demande via GET /contacts/ids.
  const [fetchContactIds, contactIdsResult] = useLazyGetContactIdsQuery();
  const filterArgsKey = useMemo(() => JSON.stringify(filterArgs), [filterArgs]);
  const filteredIds =
    contactIdsResult.currentData &&
    JSON.stringify(contactIdsResult.originalArgs) === filterArgsKey
      ? contactIdsResult.currentData
      : null;
  const fetchingIds = contactIdsResult.isFetching;

  const [updateContactInline] = useUpdateContactInlineMutation();

  const [deleteContact, { isLoading: isDeleting }] = useDeleteContactMutation();
  const [bulkDeleteContacts, { isLoading: isBulkDeleting }] =
    useBulkDeleteContactsMutation();
  const [bulkUpdateEmails, { isLoading: isBulkUpdatingEmails }] =
    useBulkUpdateEmailsMutation();

  const { data: currentUser, isLoading: currentUserLoading } = useGetMeQuery();

  const clipboardEnabled = useMemo(() => {
    if (currentUserLoading) return false;
    const perms = currentUser?.role?.permissions ?? [];
    return perms.some(
      (p: any) => p?.subject === "Contact" && p?.action === "copy"
    );
  }, [currentUserLoading, currentUser]);

  // Changement de groupe (ou effacement avec null = toute la base) :
  // le sous-groupe et les filtres de statut sont réinitialisés.
  const selectGroup = useCallback((id: string | null) => {
    setGroupId(id);
    setSubGroupId(null);
    setStatusFilter(null);
    setEmailStatusFilter(null);
    setCallOutcomeFilter(null);
  }, []);

  // Bascule Normal / Call : le tri est conservé s'il existe dans le nouveau mode.
  const setGridMode = useCallback((mode: GridMode) => {
    setGridModeState(mode);
    storeGridMode(mode);
    setSorting((prev) =>
      prev.every((s) => SORTABLE_COLUMNS[mode].includes(s.id as ContactSortField))
        ? prev
        : []
    );
  }, []);

  // Premier groupe sélectionné automatiquement au premier chargement, ou si le
  // groupe courant n'existe plus. Un groupe effacé volontairement reste vide.
  useEffect(() => {
    if (!groups.length) return;

    if (!groupsReady) {
      if (groupId === null || !groups.some((g) => g.id === groupId)) {
        selectGroup(groups[0].id);
      }
      setGroupsReady(true);
      return;
    }

    if (groupId !== null && !groups.some((g) => g.id === groupId)) {
      selectGroup(groups[0].id);
    }
  }, [groups, groupId, groupsReady, selectGroup]);

  // Mode Call : colonne « Sous-groupe » (nom depuis la liste des groupes).
  const subGroupNameById = useMemo(() => {
    const m = new Map<string, string>();
    for (const g of groups) for (const sg of g.subGroups ?? []) m.set(sg.id, sg.name);
    return m;
  }, [groups]);

  const groupOptions = useMemo<SelectOption<string>[]>(
    () => groups.map((g) => ({ value: g.id, label: g.name })),
    [groups]
  );

  const subGroups = useMemo(() => {
    if (!groupId) return [];
    return groups.find((g) => g.id === groupId)?.subGroups ?? [];
  }, [groups, groupId]);

  const subGroupOptions = useMemo<SelectOption<string>[]>(
    () => subGroups.map((sg) => ({ value: sg.id, label: sg.name })),
    [subGroups]
  );

  const templateOptions = useMemo<EmailTemplateOption[]>(
    () =>
      emailAddressTemplates.map((tpl) => ({
        value: tpl.id,
        label: tpl.name,
        pattern: tpl.pattern,
      })),
    [emailAddressTemplates]
  );

  const setColumnSearchValue = useCallback(
    (field: ContactSearchField, value: string) => {
      setColumnSearch((prev) => ({
        ...prev,
        [field]: value,
      }));
    },
    []
  );

  const openColumnSearch = useCallback(
    (field: ContactSearchField, title: string) => {
      setSearchModal({
        open: true,
        field,
        title,
        value: columnSearch[field] ?? "",
      });
    },
    [columnSearch]
  );

  const closeColumnSearch = useCallback(() => {
    setSearchModal((prev) => ({
      ...prev,
      open: false,
    }));
  }, []);

  const updateSearchModalValue = useCallback(
    (nextValue: string) => {
      setSearchModal((prev) => ({
        ...prev,
        value: nextValue,
      }));

      setColumnSearch((prev) => {
        const field = searchModal.field;
        if (!field) return prev;
        return {
          ...prev,
          [field]: nextValue,
        };
      });
    },
    [searchModal.field]
  );

  const clearActiveSearch = useCallback(() => {
    if (!searchModal.field) return;

    setColumnSearch((prev) => ({
      ...prev,
      [searchModal.field as ContactSearchField]: "",
    }));

    setSearchModal((prev) => ({
      ...prev,
      value: "",
    }));
  }, [searchModal.field]);

  // Filtrage / tri / pagination : faits côté serveur (GET /contacts/page).
  // La sélection est conservée d'une page à l'autre ; elle n'est vidée que
  // quand un filtre ou une recherche change.
  useEffect(() => {
    setSelectedIds(new Set());
  }, [
    groupId,
    subGroupId,
    statusFilter,
    emailStatusFilter,
    callOutcomeFilter,
    noteFilter,
    bouncerFilter,
    columnSearch,
  ]);

  // Filtres actifs portant sur des colonnes masquées dans le mode courant :
  // ils restent appliqués, on les signale dans la barre d'outils.
  const hiddenActiveFilters = useMemo(() => {
    // « Colonne: valeur » ; texte libre entre guillemets, listes en libellé.
    const labels: string[] = [];
    const text = (label: string, v?: string) => {
      const t = (v ?? "").trim();
      if (t) labels.push(`${label}: "${t}"`);
    };
    if (gridMode === "call") {
      if (statusFilter)
        labels.push(`Statut: ${CONTACT_STATUS_LABEL[statusFilter]}`);
      if (emailStatusFilter)
        labels.push(
          `État email: ${CONTACT_EMAIL_STATUS_LABEL[emailStatusFilter]}`
        );
      text("Fonction", columnSearch.function);
      text("Raison", columnSearch.emailStatusReason);
      text("Dernier Email", columnSearch.lastEmail);
      if (bouncerFilter)
        labels.push(
          `Bouncer: ${
            bouncerFilter === BOUNCER_NEVER_CHECKED
              ? "Jamais vérifié"
              : BOUNCER_STATUS_LABEL[bouncerFilter]
          }`
        );
    } else {
      if (callOutcomeFilter)
        labels.push(`Résultat: ${CALL_OUTCOME_LABEL[callOutcomeFilter]}`);
      if (noteFilter) labels.push(NOTE_FILTER_LABEL[noteFilter]);
    }
    return labels;
  }, [
    gridMode,
    statusFilter,
    emailStatusFilter,
    callOutcomeFilter,
    noteFilter,
    bouncerFilter,
    columnSearch.function,
    columnSearch.emailStatusReason,
    columnSearch.lastEmail,
  ]);

  const clearHiddenFilters = useCallback(() => {
    if (gridMode === "call") {
      setStatusFilter(null);
      setEmailStatusFilter(null);
      setBouncerFilter(null);
      setColumnSearch((prev) => ({
        ...prev,
        function: "",
        emailStatusReason: "",
        lastEmail: "",
      }));
    } else {
      setCallOutcomeFilter(null);
      setNoteFilter(null);
    }
  }, [gridMode]);

  const selectionCount = selectedIds.size;
  const actionsBusy = isDeleting || isBulkDeleting || isBulkUpdatingEmails;

  const toggleSelected = useCallback((id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const setSelectedForMany = useCallback((ids: string[], select: boolean) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      for (const id of ids) {
        if (select) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  }, []);

  const formatDateFR = useCallback((value: unknown) => {
    const d = parseContactDate(value);
    if (!d) return "";
    return new Intl.DateTimeFormat("fr-FR", {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
    }).format(d);
  }, []);

  const openContactInfos = useCallback((contact: Contact) => {
    setPanel({ type: "edit", contact });
  }, []);

  // Ouvre un contact par son id (pop-up « email déjà utilisé » de la fiche) :
  // il peut être dans un autre groupe / sous-groupe, donc hors de la page affichée.
  const [fetchContactById] = contactsApi.useLazyGetContactByIdQuery();
  const openContactById = useCallback(
    async (contactId: string) => {
      try {
        const contact = await fetchContactById({ id: contactId }).unwrap();
        setPanel({ type: "edit", contact });
      } catch {
        // contact supprimé entre-temps : on reste sur la fiche courante
      }
    },
    [fetchContactById]
  );

  // Pop-up « email déjà utilisé » pour l'édition dans la grille.
  const [gridEmailConflict, setGridEmailConflict] = useState<
    (EmailConflict & { email: string }) | null
  >(null);

  const openGridConflictingContact = useCallback(async () => {
    const existingId = gridEmailConflict?.existingContactId;
    setGridEmailConflict(null);
    if (existingId) await openContactById(existingId);
  }, [gridEmailConflict, openContactById]);

  const canRefresh = !!pageArgs && !contactsFetching;

  const handleRefreshContacts = useCallback(async () => {
    if (!canRefresh) return;
    try {
      await refetchContacts();
    } catch {
      //
    }
  }, [canRefresh, refetchContacts]);

  const allFilteredSelected =
    !!filteredIds &&
    filteredIds.length > 0 &&
    filteredIds.every((id) => selectedIds.has(id));

  const toggleSelectAllFiltered = useCallback(async () => {
    if (!filterArgs || fetchingIds) return;

    if (allFilteredSelected && filteredIds) {
      setSelectedForMany(filteredIds, false);
      return;
    }

    try {
      const ids = await fetchContactIds(filterArgs).unwrap();
      setSelectedForMany(ids, true);
    } catch {
      showInfo({
        title: "Erreur",
        message: "Impossible de récupérer la liste des contacts filtrés.",
      });
    }
  }, [
    allFilteredSelected,
    fetchContactIds,
    fetchingIds,
    filterArgs,
    filteredIds,
    setSelectedForMany,
  ]);

  const onRequestDelete = useCallback(
    async (contact: Contact) => {
      if (actionsBusy) return;

      const ok = await confirmDelete({
        title: "Supprimer le contact",
        message: `${contact.firstName} ${contact.lastName}\n\nCette action est définitive. Continuer ?`,
      });

      if (!ok) return;

      try {
        await deleteContact({ id: contact.id }).unwrap();

        setPanel((prev) => {
          if (prev?.type === "edit" && prev.contact.id === contact.id)
            return null;
          return prev;
        });

        setSelectedIds((prev) => {
          if (!prev.has(contact.id)) return prev;
          const next = new Set(prev);
          next.delete(contact.id);
          return next;
        });
      } catch {
        //
      }
    },
    [actionsBusy, deleteContact]
  );

  const onRequestDeleteSelected = useCallback(async () => {
    if (actionsBusy) return;
    if (selectedIds.size === 0) return;

    const ids = [...selectedIds];

    const ok = await confirmDelete({
      title: "Supprimer des contacts",
      message: `Vous allez supprimer ${ids.length} contact(s).\n\nCette action est définitive. Continuer ?`,
    });

    if (!ok) return;

    try {
      await bulkDeleteContacts({ ids }).unwrap();

      setPanel((prev) => {
        if (prev?.type !== "edit") return prev;
        if (ids.includes(prev.contact.id)) return null;
        return prev;
      });

      setSelectedIds(new Set());
    } catch {
      //
    }
  }, [actionsBusy, bulkDeleteContacts, selectedIds]);

  const onRequestBulkUpdateEmails = useCallback(
    async (payload: { pattern: string; domain: string; extension: string }) => {
      if (actionsBusy) return;
      if (selectedIds.size === 0) return;

      const ids = [...selectedIds];

      try {
        const result = await bulkUpdateEmails({
          ids,
          ...payload,
        }).unwrap();

        showInfo({
          title: "Mise à jour des emails",
          message: buildBulkUpdateSummary(result),
        });

        setSelectedIds(new Set());
      } catch {
        showInfo({
          title: "Erreur",
          message: "Une erreur est survenue pendant la mise à jour des emails.",
        });
      }
    },
    [actionsBusy, bulkUpdateEmails, selectedIds]
  );

  const getEmailStatusLabel = useCallback(
    (status?: ContactEmailStatus | null) => {
      if (!status) return "";
      return CONTACT_EMAIL_STATUS_LABEL[status] ?? status;
    },
    []
  );

  const getEmailStatusCellStyle = useCallback(
    (status?: ContactEmailStatus | null) => {
      if (
        status === ContactEmailStatus.SPAM ||
        status === ContactEmailStatus.UNSUBSCRIBED ||
        status === ContactEmailStatus.HARD_BOUNCE
      ) {
        return styles.emailStatusErrorBg;
      }

      if (status === ContactEmailStatus.SOFT_BOUNCE) {
        return styles.emailStatusWarningBg;
      }

      return null;
    },
    []
  );

  // Bouncer : rouge = invalide, orange = risqué exclu des envois
  // (boîte pleine, jetable, toxique). Catch-all et inconnu : pas de couleur.
  const getBouncerCellStyle = useCallback((c: Contact) => {
    if (c.bouncerStatus === BouncerStatus.UNDELIVERABLE) {
      return styles.emailStatusErrorBg;
    }
    if (c.bouncerReason && BOUNCER_EXCLUDING_REASONS.has(c.bouncerReason)) {
      return styles.emailStatusWarningBg;
    }
    return null;
  }, []);

  const buildUpdatePayload = useCallback((row: Contact) => {
    return {
      firstName: row.firstName,
      lastName: row.lastName,
      function: row.function,
      status: row.status,
      email: row.email,
      phoneNumber: row.phoneNumber,
      lastContact: row.lastContact,
      lastEmail: row.lastEmail,
      groupId: row.groupId,
      subGroupId: row.subGroupId,
    };
  }, []);

  const handleCellUpdate = useCallback(
    async ({ row, columnId }: { row: Contact; columnId: string }) => {
      try {
        await updateContactInline({
          id: row.id,
          data: {
            ...buildUpdatePayload(row),
            // Mode Call : le résultat n'est envoyé que s'il a été modifié.
            ...(columnId === "callOutcome"
              ? { callOutcome: row.callOutcome ?? null }
              : {}),
            // Règle métier : un RDV fait passer le contact à « Rencontré »,
            // quel que soit son statut actuel (l'utilisateur ajuste ensuite).
            ...(columnId === "callOutcome" &&
            row.callOutcome === CallOutcome.MEETING
              ? { status: Status.MET }
              : {}),
          },
        }).unwrap();
      } catch (err) {
        const conflict = getEmailConflict(err);
        if (conflict) setGridEmailConflict({ ...conflict, email: row.email });
        // Relancée : le Grid remet la cellule à sa valeur d'avant.
        throw err;
      }
    },
    [buildUpdatePayload, updateContactInline]
  );

  // --- Mode Call ---
  const [addContactCall] = useAddContactCallMutation();
  // Contacts dont l'appel (bouton téléphone) est en cours d'enregistrement.
  const [callingIds, setCallingIds] = useState<Set<string>>(() => new Set());
  // Email transactionnel : contact destinataire (fenêtre ouverte).
  const [emailTarget, setEmailTarget] = useState<Contact | null>(null);

  const registerCall = useCallback(
    async (contact: Contact) => {
      setCallingIds((prev) => new Set(prev).add(contact.id));
      try {
        await addContactCall({ id: contact.id }).unwrap();
      } catch {
        showInfo({
          title: "Appel non enregistré",
          message:
            "La date d'appel n'a pas pu être enregistrée. Réessayez dans un instant.",
        });
      } finally {
        setCallingIds((prev) => {
          const next = new Set(prev);
          next.delete(contact.id);
          return next;
        });
      }
    },
    [addContactCall]
  );

  const saveCallDates = useCallback(
    (contact: Contact, callDates: string[]) =>
      updateContactInline({ id: contact.id, data: { callDates } }).unwrap(),
    [updateContactInline]
  );

  // Texte ajouté à la fin de la note : préfixé par la date du jour.
  const saveCallNote = useCallback(
    (contact: Contact, next: string | null) => {
      const dated = next === null ? null : withNoteDate(contact.callNote, next);
      return updateContactInline({
        id: contact.id,
        data: { callNote: dated?.trim() ? dated : null },
      }).unwrap();
    },
    [updateContactInline]
  );

  const normalColumns = useMemo<GridColumnDef<Contact>[]>(
    () => [
      {
        id: "__select__",
        header: ({ table }: any) => {
          const pageRows = table.getPaginationRowModel().rows as any[];
          const pageIds = pageRows.map((r) => r.original.id as string);

          const allPageSelected =
            pageIds.length > 0 && pageIds.every((id) => selectedIds.has(id));
          const somePageSelected = pageIds.some((id) => selectedIds.has(id));

          // La sélection est vidée à chaque changement de filtre : toute
          // sélection en cours appartient donc aux contacts filtrés.
          const someFilteredSelected = selectedIds.size > 0;

          const pageIconName = allPageSelected
            ? "checkbox"
            : somePageSelected
            ? "remove-circle-outline"
            : "square-outline";

          const allIconName = allFilteredSelected ? "layers" : "layers-outline";

          return (
            <View style={styles.checkboxHeaderGroup}>
              <Pressable
                onPress={() => {
                  if (!pageIds.length) return;
                  setSelectedForMany(pageIds, !allPageSelected);
                }}
                hitSlop={8}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: allPageSelected }}
                accessibilityLabel="Sélectionner tous les contacts de la page courante"
                style={({ pressed }) => [
                  styles.checkboxHeaderBtn,
                  allPageSelected && styles.checkboxHeaderBtnActive,
                  pressed && { opacity: 0.75 },
                ]}
                disabled={actionsBusy}
              >
                <Ionicons
                  name={pageIconName as any}
                  size={16}
                  color={
                    allPageSelected || somePageSelected ? "#1F536E" : "#64748B"
                  }
                />
              </Pressable>

              <Pressable
                onPress={toggleSelectAllFiltered}
                hitSlop={8}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: allFilteredSelected }}
                accessibilityLabel="Sélectionner tous les contacts filtrés (toutes les pages)"
                style={({ pressed }) => [
                  styles.checkboxHeaderBtn,
                  (allFilteredSelected || someFilteredSelected) &&
                    styles.checkboxHeaderBtnActive,
                  pressed && { opacity: 0.75 },
                ]}
                disabled={actionsBusy || fetchingIds || total === 0}
              >
                <Ionicons
                  name={allIconName as any}
                  size={15}
                  color={
                    allFilteredSelected || someFilteredSelected
                      ? "#1F536E"
                      : "#64748B"
                  }
                />
              </Pressable>
            </View>
          );
        },
        enableSorting: false,
        meta: { width: 58 },
        cell: ({ row }) => {
          const id = row.original.id;
          const checked = selectedIds.has(id);

          return (
            <Pressable
              onPress={() => toggleSelected(id)}
              hitSlop={8}
              accessibilityRole="checkbox"
              accessibilityState={{ checked }}
              accessibilityLabel={
                checked
                  ? "Désélectionner le contact"
                  : "Sélectionner le contact"
              }
              style={({ pressed }) => [
                styles.checkboxCell,
                pressed && { opacity: 0.75 },
              ]}
              disabled={actionsBusy}
            >
              <Ionicons
                name={checked ? "checkbox" : "square-outline"}
                size={16}
                color={checked ? "#1F536E" : "#64748B"}
              />
            </Pressable>
          );
        },
      },

      {
        accessorKey: "lastName",
        header: () => (
          <SearchableTextHeader
            title="Nom"
            active={(columnSearch.lastName ?? "").trim().length > 0}
            onPress={() => openColumnSearch("lastName", "Nom")}
            disabled={actionsBusy}
          />
        ),
        meta: { editable: true },
      },
      {
        accessorKey: "firstName",
        header: () => (
          <SearchableTextHeader
            title="Prénom"
            active={(columnSearch.firstName ?? "").trim().length > 0}
            onPress={() => openColumnSearch("firstName", "Prénom")}
            disabled={actionsBusy}
          />
        ),
        meta: { editable: true },
      },
      {
        accessorKey: "email",
        header: () => (
          <SearchableTextHeader
            title="Email"
            active={(columnSearch.email ?? "").trim().length > 0}
            onPress={() => openColumnSearch("email", "Email")}
            disabled={actionsBusy}
          />
        ),
        meta: { editable: true, inputType: "email" },
      },
      {
        accessorKey: "function",
        header: () => (
          <SearchableTextHeader
            title="Fonction"
            active={(columnSearch.function ?? "").trim().length > 0}
            onPress={() => openColumnSearch("function", "Fonction")}
            disabled={actionsBusy}
          />
        ),
        meta: { editable: true, width: 250 },
      },

      {
        accessorKey: "emailStatus",
        header: () => (
          <View style={styles.statusHeader}>
            <Text style={styles.statusHeaderText} numberOfLines={1}>
              État email
            </Text>

            <EmailStatusHeaderFilterButton
              value={emailStatusFilter}
              onChange={setEmailStatusFilter}
              disabled={actionsBusy}
            />
          </View>
        ),
        enableSorting: false,
        meta: {
          width: 170,
          cellContainerStyle: ({ row }) =>
            getEmailStatusCellStyle((row as Contact).emailStatus),
        },
        cell: ({ row }) => (
          <Text style={styles.cellText} numberOfLines={1}>
            {getEmailStatusLabel(row.original.emailStatus)}
          </Text>
        ),
      },
      {
        accessorKey: "emailStatusReason",
        header: () => (
          <SearchableTextHeader
            title="Raison"
            active={(columnSearch.emailStatusReason ?? "").trim().length > 0}
            onPress={() => openColumnSearch("emailStatusReason", "Raison")}
            disabled={actionsBusy}
          />
        ),
        enableSorting: false,
        meta: {
          width: 220,
          cellContainerStyle: ({ row }) =>
            getEmailStatusCellStyle((row as Contact).emailStatus),
        },
        cell: ({ row }) => (
          <Text style={styles.cellText} numberOfLines={1}>
            {row.original.emailStatusReason ?? ""}
          </Text>
        ),
      },

      // Vérification Bouncer (lecture seule, écrite avant chaque campagne).
      {
        accessorKey: "bouncerStatus",
        header: () => (
          <View style={styles.statusHeader}>
            <Text style={styles.statusHeaderText} numberOfLines={1}>
              Bouncer Verif
            </Text>
            <OptionHeaderFilterButton<BouncerStatusFilter>
              value={bouncerFilter}
              onChange={setBouncerFilter}
              options={bouncerStatusFilterOptions}
              subject="la vérification Bouncer"
              disabled={actionsBusy}
            />
          </View>
        ),
        enableSorting: false,
        meta: {
          width: 190,
          cellContainerStyle: ({ row }) =>
            getBouncerCellStyle(row as Contact),
        },
        cell: ({ row }) => {
          const c = row.original;
          if (!c.bouncerStatus) return null;
          const date = formatDateFR(c.bouncerCheckedAt);
          return (
            <Text style={styles.cellText} numberOfLines={1}>
              {BOUNCER_STATUS_LABEL[c.bouncerStatus] ?? c.bouncerStatus}
              {date ? ` (${date})` : ""}
            </Text>
          );
        },
      },
      {
        accessorKey: "bouncerReason",
        header: "Raison rejet",
        enableSorting: false,
        meta: {
          width: 200,
          cellContainerStyle: ({ row }) =>
            getBouncerCellStyle(row as Contact),
        },
        cell: ({ row }) => {
          const c = row.original;
          // Adresse valide : pas de raison à afficher.
          if (!c.bouncerStatus || c.bouncerStatus === BouncerStatus.DELIVERABLE)
            return null;
          return (
            <Text style={styles.cellText} numberOfLines={1}>
              {getBouncerReasonLabel(c.bouncerReason)}
            </Text>
          );
        },
      },

      {
        accessorKey: "status",
        header: () => (
          <View style={styles.statusHeader}>
            <Text style={styles.statusHeaderText} numberOfLines={1}>
              Statut
            </Text>

            <StatusHeaderFilterButton
              value={statusFilter}
              onChange={setStatusFilter}
              disabled={actionsBusy}
            />
          </View>
        ),
        enableSorting: false,
        meta: {
          editable: true,
          editor: "select",
          selectOptions: contactStatusOptions,
          width: 150,
          updateValue: (row: Contact, value: unknown) => ({
            ...row,
            status:
              typeof value === "string"
                ? (value as Status)
                : ((value as any)?.value as Status),
          }),
          editorContainerStyle: ({ value }) =>
            String(value) === Status.TO_VERIFY ? styles.statusToVerifyBg : null,
        },
      },

      {
        id: "phoneNumberFirst",
        header: () => (
          <SearchableTextHeader
            title="Téléphone"
            active={(columnSearch.phoneNumberFirst ?? "").trim().length > 0}
            onPress={() => openColumnSearch("phoneNumberFirst", "Téléphone")}
            disabled={actionsBusy}
          />
        ),
        accessorFn: (row) => row.phoneNumber?.[0] ?? "",
        cell: (info) => String(info.getValue() ?? ""),
        meta: {
          editable: true,
          formatDisplay: formatPhoneDisplay,
          updateValue: (row: Contact, value: unknown) => ({
            ...row,
            phoneNumber: [String(value ?? ""), row.phoneNumber?.[1] ?? ""],
          }),
        },
      },
      {
        accessorKey: "lastEmail",
        header: () => (
          <SearchableTextHeader
            title="Dernier Email"
            active={(columnSearch.lastEmail ?? "").trim().length > 0}
            onPress={() => openColumnSearch("lastEmail", "Dernier Email")}
            disabled={actionsBusy}
          />
        ),
        meta: { editable: false },
      },
      {
        accessorKey: "lastContact",
        header: "Date de contact",
        cell: (info) => formatDateFR(info.getValue()),
        // Tri serveur sur lastContactDate (sortField = "lastContact").
      },
      {
        id: "actions",
        header: () => (
          <View style={styles.actionsHeader}>
            <Pressable
              onPress={handleRefreshContacts}
              disabled={!canRefresh}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="Rafraîchir les contacts"
              style={({ pressed }) => [
                styles.actionsHeaderBtn,
                !canRefresh && styles.actionsHeaderBtnDisabled,
                pressed && canRefresh && { opacity: 0.75 },
              ]}
            >
              <Ionicons
                name="refresh-outline"
                size={16}
                color={canRefresh ? "#1F536E" : "#94A3B8"}
              />
            </Pressable>
          </View>
        ),
        enableSorting: false,
        meta: { width: gridMode === "call" ? 124 : 64 },
        cell: ({ row }) => (
          <View style={styles.rowActions}>
            {gridMode === "call" ? (
              <Pressable
                onPress={() => registerCall(row.original)}
                disabled={actionsBusy || callingIds.has(row.original.id)}
                hitSlop={8}
                style={({ pressed }) => ({
                  width: 26,
                  height: 26,
                  borderRadius: 8,
                  alignItems: "center",
                  justifyContent: "center",
                  opacity:
                    actionsBusy || callingIds.has(row.original.id)
                      ? 0.4
                      : pressed
                      ? 0.7
                      : 1,
                })}
                accessibilityRole="button"
                accessibilityLabel="Enregistrer un appel aujourd'hui"
              >
                <Ionicons name="call-outline" size={16} color="#1F536E" />
              </Pressable>
            ) : null}

            {gridMode === "call" ? (
              <Pressable
                onPress={() => setEmailTarget(row.original)}
                disabled={actionsBusy}
                hitSlop={8}
                style={({ pressed }) => ({
                  width: 26,
                  height: 26,
                  borderRadius: 8,
                  alignItems: "center",
                  justifyContent: "center",
                  opacity: actionsBusy ? 0.4 : pressed ? 0.7 : 1,
                })}
                accessibilityRole="button"
                accessibilityLabel="Envoyer un email"
              >
                <Ionicons name="mail-outline" size={16} color="#1F536E" />
              </Pressable>
            ) : null}

            <Pressable
              onPress={() => onRequestDelete(row.original)}
              disabled={actionsBusy}
              hitSlop={8}
              style={({ pressed }) => ({
                width: 26,
                height: 26,
                borderRadius: 8,
                alignItems: "center",
                justifyContent: "center",
                opacity: actionsBusy ? 0.4 : pressed ? 0.7 : 1,
              })}
              accessibilityRole="button"
              accessibilityLabel="Supprimer le contact"
            >
              <Ionicons name="trash-outline" size={16} color="#B91C1C" />
            </Pressable>

            <Pressable
              onPress={() => openContactInfos(row.original)}
              hitSlop={8}
              style={({ pressed }) => ({
                width: 26,
                height: 26,
                borderRadius: 8,
                alignItems: "center",
                justifyContent: "center",
                opacity: pressed ? 0.7 : 1,
              })}
              accessibilityRole="button"
              accessibilityLabel="Ouvrir la fiche contact"
              disabled={actionsBusy}
            >
              <Ionicons name="open-outline" size={16} color="#1F536E" />
            </Pressable>
          </View>
        ),
      },
    ],
    [
      actionsBusy,
      allFilteredSelected,
      callingIds,
      columnSearch.email,
      columnSearch.emailStatusReason,
      columnSearch.firstName,
      columnSearch.function,
      columnSearch.lastEmail,
      columnSearch.lastName,
      columnSearch.phoneNumberFirst,
      bouncerFilter,
      canRefresh,
      emailStatusFilter,
      fetchingIds,
      getBouncerCellStyle,
      formatDateFR,
      getEmailStatusCellStyle,
      getEmailStatusLabel,
      gridMode,
      handleRefreshContacts,
      onRequestDelete,
      registerCall,
      openColumnSearch,
      openContactInfos,
      selectedIds,
      setSelectedForMany,
      statusFilter,
      toggleSelectAllFiltered,
      toggleSelected,
      total,
    ]
  );

  // Colonnes du mode Call. Les colonnes communes (sélection, nom, prénom,
  // téléphone, email, actions) sont celles du mode Normal (recherche, édition).
  const callColumns = useMemo<GridColumnDef<Contact>[]>(() => {
    const shared = (id: string) => {
      const col = normalColumns.find(
        (c) => (c.id ?? (c as { accessorKey?: string }).accessorKey) === id
      );
      if (!col) throw new Error(`Colonne introuvable : ${id}`);
      return col;
    };

    const callOutcomeSelectOptions = [
      { value: CALL_OUTCOME_NONE, label: "—" },
      ...callOutcomeOptions,
    ];

    return [
      shared("__select__"),
      shared("lastName"),
      shared("firstName"),
      {
        id: "subGroup",
        header: "Sous-groupe",
        enableSorting: false,
        accessorFn: (row) => subGroupNameById.get(row.subGroupId) ?? "",
        meta: { width: 160 },
        cell: (info) => (
          <Text style={styles.cellText} numberOfLines={1}>
            {String(info.getValue() ?? "")}
          </Text>
        ),
      },
      shared("phoneNumberFirst"),
      {
        id: "phoneNumberSecond",
        header: "Téléphone 2",
        enableSorting: false,
        accessorFn: (row) => row.phoneNumber?.[1] ?? "",
        meta: {
          editable: true,
          formatDisplay: formatPhoneDisplay,
          updateValue: (row: Contact, value: unknown) => ({
            ...row,
            phoneNumber: [row.phoneNumber?.[0] ?? "", String(value ?? "")],
          }),
        },
      },
      shared("email"),
      {
        // id = champ de tri serveur (sortField "lastCall" -> lastCallDate).
        id: "lastCall",
        header: "Dernier appel",
        accessorFn: (row) => row.callDates?.[0] ?? "",
        meta: { width: 150 },
        cell: ({ row }) => (
          <CallDatesCell
            dates={row.original.callDates ?? []}
            onChange={(next) => saveCallDates(row.original, next)}
            disabled={actionsBusy}
          />
        ),
      },
      {
        accessorKey: "callOutcome",
        header: () => (
          <View style={styles.statusHeader}>
            <Text style={styles.statusHeaderText} numberOfLines={1}>
              Résultat
            </Text>
            <OptionHeaderFilterButton<CallOutcome>
              value={callOutcomeFilter}
              onChange={setCallOutcomeFilter}
              options={callOutcomeOptions}
              subject="le résultat"
              disabled={actionsBusy}
            />
          </View>
        ),
        enableSorting: false,
        meta: {
          editable: true,
          editor: "select",
          selectOptions: callOutcomeSelectOptions,
          selectPlaceholder: "—",
          width: 160,
          updateValue: (row: Contact, value: unknown) => {
            const v = String(value ?? "");
            return {
              ...row,
              callOutcome:
                v === CALL_OUTCOME_NONE || v === "" ? null : (v as CallOutcome),
            };
          },
        },
      },
      {
        id: "callNote",
        header: () => (
          <View style={styles.statusHeader}>
            <Text style={styles.statusHeaderText} numberOfLines={1}>
              Note
            </Text>
            <OptionHeaderFilterButton<NoteFilter>
              value={noteFilter}
              onChange={setNoteFilter}
              options={noteFilterOptions}
              subject="la note"
              allLabel="Toutes"
              disabled={actionsBusy}
            />
          </View>
        ),
        enableSorting: false,
        accessorFn: (row) => row.callNote ?? "",
        meta: { width: 220 },
        cell: ({ row }) => (
          <NoteCell
            note={row.original.callNote}
            title={`Note — ${row.original.lastName} ${row.original.firstName}`}
            onSave={(next) => saveCallNote(row.original, next)}
            disabled={actionsBusy}
          />
        ),
      },
      shared("actions"),
    ];
  }, [
    actionsBusy,
    callOutcomeFilter,
    noteFilter,
    normalColumns,
    saveCallDates,
    saveCallNote,
    subGroupNameById,
  ]);

  const columns = gridMode === "call" ? callColumns : normalColumns;

  const selectedContact = panel?.type === "edit" ? panel.contact : null;

  const isInfosOpen = panel !== null;
  // Le groupe / sous-groupe se choisit dans la fiche (pré-rempli avec la barre d'outils).
  const canAddContact = true;

  return (
    <View style={[styles.screen, { backgroundColor: backgroundLight }]}>
      <View style={styles.toolbar}>
        <Select<string>
          label="Groupe"
          value={groupId}
          options={groupOptions}
          placeholder="Tous les groupes"
          onChange={selectGroup}
          // Effacer le groupe efface aussi le sous-groupe (selectGroup).
          onClear={() => selectGroup(null)}
          searchable
          searchPlaceholder="Rechercher un groupe..."
          disabled={groupsLoading || groupOptions.length === 0 || actionsBusy}
        />

        <Select<string>
          label="Sous-Groupe"
          value={subGroupId}
          options={subGroupOptions}
          placeholder="Tous les sous-groupes"
          onChange={(id) => setSubGroupId(id)}
          onClear={() => setSubGroupId(null)}
          searchable
          searchPlaceholder="Rechercher un sous-groupe..."
          disabled={!groupId || subGroupOptions.length === 0 || actionsBusy}
        />

        <Pressable
          onPress={() => {
            if (!canAddContact) return;
            setPanel({ type: "create" });
          }}
          disabled={!canAddContact || actionsBusy}
          style={({ pressed }) => [
            styles.addBtn,
            (!canAddContact || actionsBusy) && styles.addBtnDisabled,
            pressed && canAddContact && !actionsBusy && styles.addBtnPressed,
          ]}
        >
          <Text style={styles.addBtnText}>Ajouter Contact</Text>
        </Pressable>

        <MultiSelectionOptions
          selectedCount={selectionCount}
          disabled={actionsBusy}
          onDelete={onRequestDeleteSelected}
          onApplyEmailTemplate={onRequestBulkUpdateEmails}
          templateOptions={templateOptions}
          templatesLoading={emailTemplatesLoading}
        />

        <View style={styles.countBox}>
          {contactsFetching ? (
            <ActivityIndicator
              size="small"
              color="#1F536E"
              accessibilityLabel="Chargement des contacts"
            />
          ) : null}
          {pageArgs && pageData ? (
            <Text style={styles.countText}>
              {total.toLocaleString("fr-FR")} contact{total > 1 ? "s" : ""}
            </Text>
          ) : null}
        </View>

        {hiddenActiveFilters.length > 0 ? (
          <View style={styles.hiddenFilters}>
            <Text style={styles.hiddenFiltersText} numberOfLines={1}>
              Filtres actifs sur colonnes masquées :{" "}
              {hiddenActiveFilters.join(", ")}
            </Text>
            <Pressable
              onPress={clearHiddenFilters}
              disabled={actionsBusy}
              accessibilityRole="button"
              accessibilityLabel="Effacer les filtres des colonnes masquées"
            >
              <Text style={styles.hiddenFiltersClear}>Effacer</Text>
            </Pressable>
          </View>
        ) : null}

        {/* Bascule Normal / Call, en haut à droite */}
        <View style={styles.modeSwitch} accessibilityRole="radiogroup">
          {(["normal", "call"] as const).map((mode) => {
            const active = gridMode === mode;
            return (
              <Pressable
                key={mode}
                onPress={() => setGridMode(mode)}
                disabled={active}
                accessibilityRole="radio"
                accessibilityState={{ selected: active }}
                style={({ pressed }) => [
                  styles.modeSwitchBtn,
                  active && styles.modeSwitchBtnActive,
                  pressed && !active && { opacity: 0.8 },
                ]}
              >
                <Text
                  style={[
                    styles.modeSwitchText,
                    active && styles.modeSwitchTextActive,
                  ]}
                >
                  {mode === "normal" ? "Normal" : "Call"}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      <View style={styles.content}>
        <View style={[styles.panelContainer, { borderColor: border }]}>
          <View style={{ flex: 1, display: isInfosOpen ? "none" : "flex" }}>
            <Grid
              data={contacts}
              columns={columns}
              // Lignes identifiées par contact (et non par position) : changer
              // de page ne réutilise pas les cellules d'un autre contact.
              getRowId={getContactRowId}
              pageSize={PAGE_SIZE}
              striped
              manualPagination
              manualSorting
              rowCount={total}
              pagination={pagination}
              onPaginationChange={onPaginationChange}
              sorting={sorting}
              onSortingChange={setSorting}
              clipboardEnabled={clipboardEnabled}
              onCellUpdate={handleCellUpdate}
            />
          </View>

          <View style={{ flex: 1, display: isInfosOpen ? "flex" : "none" }}>
            <ContactInfos
              mode={panel?.type === "create" ? "create" : "edit"}
              initialContact={selectedContact}
              groupIdSelected={groupId}
              subGroupIdSelected={subGroupId}
              onClose={() => setPanel(null)}
              onRequestDelete={onRequestDelete}
              onOpenContact={openContactById}
            />
          </View>
        </View>
      </View>

      <TransactionalEmailDialog
        contact={emailTarget}
        onClose={() => setEmailTarget(null)}
        onSent={(c) =>
          showInfo({
            title: "Email envoyé",
            message: `Email envoyé à ${c.email}. Suivi dans Email › Individuelle.`,
          })
        }
      />

      <ConfirmDialog
        open={gridEmailConflict !== null}
        title="Ce contact existe déjà"
        message={`Un contact avec l'email « ${
          gridEmailConflict?.email ?? ""
        } » existe déjà dans notre base de données.`}
        cancelText="Fermer"
        confirmText={
          gridEmailConflict?.existingContactId ? "Ouvrir le contact" : "OK"
        }
        danger={false}
        confirmFirst
        lightButtons
        onCancel={() => setGridEmailConflict(null)}
        onConfirm={openGridConflictingContact}
      />

      <Modal
        visible={searchModal.open}
        transparent
        animationType="fade"
        onRequestClose={closeColumnSearch}
      >
        <View style={styles.menuOverlayRoot}>
          <Pressable
            style={styles.menuOverlayBackdrop}
            onPress={closeColumnSearch}
          />

          <View style={styles.headerSearchMenuCentered}>
            <Text style={styles.headerSearchMenuTitle}>
              Rechercher : {searchModal.title}
            </Text>

            <TextInput
              value={searchModal.value}
              onChangeText={updateSearchModalValue}
              autoFocus
              placeholder="Contient..."
              style={styles.headerSearchInput}
              autoCapitalize="none"
              autoCorrect={false}
            />

            <View style={styles.headerSearchActions}>
              <Pressable
                onPress={clearActiveSearch}
                style={({ pressed }) => [
                  styles.headerSearchSecondaryBtn,
                  pressed && styles.btnPressed,
                ]}
              >
                <Text style={styles.headerSearchSecondaryBtnText}>Effacer</Text>
              </Pressable>

              <Pressable
                onPress={closeColumnSearch}
                style={({ pressed }) => [
                  styles.headerSearchPrimaryBtn,
                  pressed && styles.primaryBtnPressed,
                ]}
              >
                <Text style={styles.headerSearchPrimaryBtnText}>Fermer</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, padding: 16 },
  toolbar: {
    flexDirection: "row",
    alignItems: "flex-end",
    gap: 12,
    justifyContent: "flex-start",
    flexWrap: "wrap",
  },
  content: { marginTop: 16, flex: 1 },
  panelContainer: {
    flex: 1,
    borderRadius: 14,
    alignItems: "stretch",
    justifyContent: "flex-start",
  },

  addBtn: {
    height: 36,
    paddingHorizontal: 14,
    borderRadius: 12,
    backgroundColor: "#1F536E",
    justifyContent: "center",
    alignItems: "center",
  },
  addBtnDisabled: { backgroundColor: "#94A3B8" },
  addBtnPressed: { opacity: 0.85 },
  addBtnText: { color: "white", fontWeight: "800", fontSize: 13 },

  countBox: {
    height: 36,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginLeft: "auto",
  },
  countText: {
    fontSize: 13,
    fontWeight: "700",
    color: "#475569",
  },

  // Filtres actifs sur des colonnes masquées par le mode courant.
  hiddenFilters: {
    height: 36,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 10,
    borderRadius: 999,
    backgroundColor: "#FEF3C7",
    flexShrink: 1,
    minWidth: 0,
  },
  hiddenFiltersText: {
    flexShrink: 1,
    fontSize: 12,
    fontWeight: "700",
    color: "#92400E",
  },
  hiddenFiltersClear: {
    fontSize: 12,
    fontWeight: "900",
    color: "#1F536E",
    textDecorationLine: "underline",
  },

  // Bascule Normal / Call.
  modeSwitch: {
    height: 36,
    flexDirection: "row",
    padding: 3,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: "#E5E7EB",
    backgroundColor: "#FFFFFF",
  },
  modeSwitchBtn: {
    paddingHorizontal: 14,
    borderRadius: 999,
    justifyContent: "center",
  },
  modeSwitchBtnActive: { backgroundColor: "#1F536E" },
  modeSwitchText: { fontSize: 13, fontWeight: "800", color: "#1F536E" },
  modeSwitchTextActive: { color: "#FFFFFF" },

  checkboxHeader: {
    width: "100%",
    alignItems: "center",
    justifyContent: "center",
  },
  checkboxHeaderGroup: {
    width: "100%",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
  },
  checkboxHeaderBtn: {
    width: 22,
    height: 22,
    borderRadius: 7,
    borderWidth: 1,
    borderColor: "#CBD5E1",
    backgroundColor: "white",
    alignItems: "center",
    justifyContent: "center",
  },
  checkboxHeaderBtnActive: {
    borderColor: "#93C5FD",
    backgroundColor: "#EFF6FF",
  },
  checkboxCell: {
    width: "100%",
    minHeight: 16,
    alignItems: "center",
    justifyContent: "center",
  },

  actionsHeader: {
    width: "100%",
    alignItems: "center",
    justifyContent: "center",
  },
  actionsHeaderBtn: {
    width: 26,
    height: 26,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
  },
  actionsHeaderBtnDisabled: {
    opacity: 0.55,
  },

  rowActions: {
    width: "100%",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 2,
  },

  searchableHeader: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  searchableHeaderText: {
    fontSize: 12,
    fontWeight: "800",
    flexShrink: 1,
  },

  headerSearchAnchor: {
    marginLeft: "auto",
  },
  headerSearchBtn: {
    width: 28,
    height: 28,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "#CBD5E1",
    backgroundColor: "white",
    alignItems: "center",
    justifyContent: "center",
    position: "relative",
  },
  headerSearchBtnActive: {
    borderColor: "#93C5FD",
    backgroundColor: "#EFF6FF",
  },
  headerSearchBtnDim: {
    opacity: 0.7,
  },
  headerSearchDot: {
    position: "absolute",
    top: 4,
    right: 4,
    width: 6,
    height: 6,
    borderRadius: 999,
    backgroundColor: "#1D4ED8",
  },

  headerSearchMenuCentered: {
    alignSelf: "center",
    marginTop: 120,
    width: 320,
    maxWidth: "92%",
    backgroundColor: "white",
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "#E2E8F0",
    padding: 12,
    shadowColor: "#000",
    shadowOpacity: 0.12,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 8 },
    elevation: 8,
    gap: 10,
  },
  headerSearchMenuTitle: {
    fontSize: 13,
    fontWeight: "800",
    color: "#0F172A",
  },
  headerSearchInput: {
    borderWidth: 1,
    borderColor: "#CBD5E1",
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    backgroundColor: "white",
    fontSize: 14,
    fontWeight: "600",
    color: "#0F172A",
  },
  headerSearchActions: {
    flexDirection: "row",
    justifyContent: "flex-end",
    gap: 8,
  },
  headerSearchSecondaryBtn: {
    height: 34,
    paddingHorizontal: 12,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "#CBD5E1",
    backgroundColor: "white",
    justifyContent: "center",
    alignItems: "center",
  },
  headerSearchSecondaryBtnText: {
    color: "#0F172A",
    fontWeight: "700",
    fontSize: 12,
  },
  headerSearchPrimaryBtn: {
    height: 34,
    paddingHorizontal: 12,
    borderRadius: 10,
    backgroundColor: "#1F536E",
    justifyContent: "center",
    alignItems: "center",
  },
  headerSearchPrimaryBtnText: {
    color: "white",
    fontWeight: "800",
    fontSize: 12,
  },

  statusHeader: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  statusHeaderText: {
    fontSize: 12,
    fontWeight: "800",
    flexShrink: 1,
  },

  statusFilterAnchor: {
    marginLeft: "auto",
  },
  statusFilterBtn: {
    width: 28,
    height: 28,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "#CBD5E1",
    backgroundColor: "white",
    alignItems: "center",
    justifyContent: "center",
    position: "relative",
  },
  statusFilterBtnActive: {
    borderColor: "#93C5FD",
    backgroundColor: "#EFF6FF",
  },
  statusFilterBtnDim: {
    opacity: 0.7,
  },
  statusFilterDot: {
    position: "absolute",
    top: 4,
    right: 4,
    width: 6,
    height: 6,
    borderRadius: 999,
    backgroundColor: "#1D4ED8",
  },

  menuOverlayRoot: {
    flex: 1,
  },
  menuOverlayBackdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: "transparent",
  },
  statusFilterMenu: {
    position: "absolute",
    backgroundColor: "white",
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "#E2E8F0",
    padding: 8,
    shadowColor: "#000",
    shadowOpacity: 0.12,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 8 },
    elevation: 8,
  },
  statusFilterMenuTitle: {
    fontSize: 13,
    fontWeight: "800",
    color: "#0F172A",
    paddingHorizontal: 8,
    paddingTop: 4,
  },
  statusFilterMenuSubtitle: {
    fontSize: 12,
    color: "#64748B",
    paddingHorizontal: 8,
    paddingTop: 2,
    paddingBottom: 4,
  },
  statusFilterMenuDivider: {
    height: 1,
    backgroundColor: "#E2E8F0",
    marginVertical: 6,
  },
  statusFilterMenuItem: {
    minHeight: 38,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
  },
  statusFilterMenuItemSelected: {
    backgroundColor: "#EFF6FF",
  },
  statusFilterMenuItemPressed: {
    opacity: 0.75,
  },
  statusFilterMenuItemText: {
    fontSize: 13,
    fontWeight: "600",
    color: "#0F172A",
  },
  statusFilterMenuItemTextSelected: {
    color: "#1F536E",
    fontWeight: "800",
  },

  statusToVerifyBg: {
    backgroundColor: "#FEF08A",
    borderRadius: 10,
    padding: 2,
  },

  emailStatusErrorBg: {
    backgroundColor: "#FEE2E2",
    borderRadius: 10,
  },
  emailStatusWarningBg: {
    backgroundColor: "#FED7AA",
    borderRadius: 10,
  },

  cellText: {
    fontSize: 13,
    fontWeight: "600",
  },

  btnPressed: {
    opacity: 0.8,
  },
  primaryBtnPressed: {
    opacity: 0.85,
  },
});
