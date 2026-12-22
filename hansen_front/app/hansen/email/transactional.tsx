import { Grid, type GridColumnDef } from "@/components/grid/Grid";
import { useThemeColor } from "@/hooks/use-theme-color";
import {
  TRANSACTIONAL_FAILED_STATUSES,
  TRANSACTIONAL_STATUS_LABEL,
  type TransactionalEmail,
  useGetTransactionalEmailsQuery,
} from "@/services/emailApi";
import { Ionicons } from "@expo/vector-icons";
import React, { useMemo } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

/** Emails les plus récents chargés (le serveur accepte jusqu'à 1000). */
const HISTORY_LIMIT = 1000;

function formatDateTimeFR(value?: string | null) {
  if (!value) return "";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat("fr-FR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(d);
}

const UNKNOWN = "UNKNOWN";
const contactName = (e: TransactionalEmail) =>
  [e.contactLastName, e.contactFirstName]
    .filter((n) => n && n !== UNKNOWN)
    .join(" ");

/**
 * « Email transactionnel » : historique des emails envoyés un par un depuis le
 * mode Call (statut mis à jour par le webhook Brevo).
 */
export default function TransactionalEmailsScreen() {
  const backgroundLight = useThemeColor({}, "backgroundLight");
  const backgroundSecond = useThemeColor({}, "backgroundSecond");
  const text = useThemeColor({}, "text");

  const { data, isFetching, refetch } = useGetTransactionalEmailsQuery(
    { limit: HISTORY_LIMIT, offset: 0 },
    { refetchOnMountOrArgChange: true }
  );
  const rows = useMemo(() => data?.items ?? [], [data?.items]);
  const total = data?.total ?? 0;

  const columns = useMemo<GridColumnDef<TransactionalEmail>[]>(
    () => [
      {
        accessorKey: "sentAt",
        header: "Envoyé le",
        meta: { width: 150 },
        cell: (info) => formatDateTimeFR(info.getValue() as string),
      },
      {
        id: "contact",
        header: "Contact",
        meta: { width: 180 },
        accessorFn: (row) => contactName(row),
      },
      { accessorKey: "email", header: "Email", meta: { width: 240 } },
      {
        id: "subGroup",
        header: "Groupe / Sous-groupe",
        meta: { width: 220 },
        accessorFn: (row) =>
          [row.groupName, row.subGroupName].filter(Boolean).join(" › "),
      },
      { accessorKey: "subject", header: "Objet" },
      {
        id: "sender",
        header: "Envoyé par",
        meta: { width: 180 },
        accessorFn: (row) => row.senderName || row.senderEmail,
      },
      {
        accessorKey: "status",
        header: "Statut",
        meta: { width: 140 },
        cell: ({ row }) => {
          const e = row.original;
          const failed = TRANSACTIONAL_FAILED_STATUSES.has(e.status);
          return (
            <Text
              numberOfLines={1}
              style={[styles.status, failed && styles.statusFailed]}
            >
              {TRANSACTIONAL_STATUS_LABEL[e.status] ?? e.status}
              {e.statusReason ? ` (${e.statusReason})` : ""}
            </Text>
          );
        },
      },
    ],
    []
  );

  return (
    <View style={[styles.container, { backgroundColor: backgroundLight }]}>
      <View style={styles.pageHeader}>
        <Text style={[styles.count, { color: text }]}>
          {total > HISTORY_LIMIT
            ? `${HISTORY_LIMIT.toLocaleString("fr-FR")} plus récents sur ${total.toLocaleString("fr-FR")} emails`
            : `${total.toLocaleString("fr-FR")} email${total > 1 ? "s" : ""}`}
        </Text>
        <Pressable
          onPress={() => refetch()}
          disabled={isFetching}
          style={({ pressed }) => [
            styles.button,
            pressed && styles.pressed,
            { backgroundColor: backgroundSecond },
          ]}
          accessibilityRole="button"
          accessibilityLabel="Rafraîchir"
        >
          <Ionicons name="refresh-outline" size={18} color={text} />
          <Text style={[styles.btnText, { color: text }]}>
            {isFetching ? "Chargement…" : "Rafraîchir"}
          </Text>
        </Pressable>
      </View>

      <View style={styles.content}>
        <Grid data={rows} columns={columns} pageSize={15} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, padding: 15 },
  pageHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    height: 40,
    marginBottom: 15,
  },
  count: { fontSize: 13, fontWeight: "800" },
  button: {
    height: 35,
    paddingHorizontal: 12,
    borderRadius: 10,
    borderWidth: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  pressed: { opacity: 0.8 },
  btnText: { fontSize: 13, fontWeight: "800" },
  content: { flex: 1 },
  status: { fontSize: 13, fontWeight: "700", color: "#047857" },
  statusFailed: { color: "#B91C1C" },
});
