import { EmailInfos } from "@/components/emails/EmailInfos";
import { NewEmail } from "@/components/emails/NewEmail";
import {
  describeVerification,
  verificationSubGroupsLabel,
  VerifyEmails,
} from "@/components/emails/VerifyEmails";
import { Grid, type GridColumnDef } from "@/components/grid/Grid";
import { Select } from "@/components/ui/Select";
import type { SelectOption } from "@/components/ui/select.types";
import { useThemeColor } from "@/hooks/use-theme-color";
import {
  EMAIL_SEND_VERIFYING_STATUS,
  EMAIL_VERIFICATION_STATUS_LABEL,
  useGetEmailMarketingCampaignsQuery,
  useGetEmailVerificationsQuery,
} from "@/services/emailApi";
import { Ionicons } from "@expo/vector-icons";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

type PanelState =
  | { type: "grid" }
  | { type: "emailInfos"; emailId: string }
  | { type: "newEmail" }
  | { type: "verifyEmails" };

/** Campagne d'email, ou vérification des emails (bouton dédié). */
type RowKind = "campaign" | "verification";

const KIND_LABEL: Record<RowKind, string> = {
  campaign: "Campagne d'email",
  verification: "Vérification",
};

const ALL_KINDS = "ALL";
type KindFilter = RowKind | typeof ALL_KINDS;

const KIND_FILTER_OPTIONS: SelectOption<KindFilter>[] = [
  { value: ALL_KINDS, label: "Toutes" },
  { value: "campaign", label: KIND_LABEL.campaign },
  { value: "verification", label: KIND_LABEL.verification },
];

type CampaignRow = {
  id: string;
  kind: RowKind;

  // ✅ peut être absent pour les campagnes MANUAL
  brevoCampaignId?: string | null;

  // ✅ utile pour afficher "MANUAL" (vérification : "BOUNCER")
  source?: "BREVO" | "MANUAL" | "BOUNCER";

  subject: string;
  status: string;
  createdAt?: string | null;
  scheduledAt?: string | null;
};

function formatDateFR(value?: string | null) {
  if (!value) return "";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat("fr-FR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(d);
}

export default function EmailsScreen() {
  const backgroundLight = useThemeColor({}, "backgroundLight");
  const backgroundSecond = useThemeColor({}, "backgroundSecond");
  const text = useThemeColor({}, "text");

  const [panel, setPanel] = useState<PanelState>({ type: "grid" });
  const [kindFilter, setKindFilter] = useState<KindFilter>(ALL_KINDS);

  // Rafraîchissement auto tant qu'une campagne attend la vérification Bouncer
  // (elle part toute seule à la fin, son statut change côté serveur).
  const [pollingInterval, setPollingInterval] = useState(0);

  const { data, isFetching } = useGetEmailMarketingCampaignsQuery(
    { limit: 50, offset: 0 },
    { pollingInterval }
  );

  const campaigns = useMemo(() => data?.items ?? [], [data?.items]);

  const hasVerifyingCampaign = campaigns.some(
    (c) => c.status === EMAIL_SEND_VERIFYING_STATUS
  );
  useEffect(() => {
    setPollingInterval(hasVerifyingCampaign ? 15_000 : 0);
  }, [hasVerifyingCampaign]);

  // Vérifications des emails (hors campagnes), même rafraîchissement auto.
  const [verificationsPolling, setVerificationsPolling] = useState(0);
  // Uniquement les vérifications seules : les campagnes sont déjà listées.
  const { data: verifications = [] } = useGetEmailVerificationsQuery(
    { limit: 50, kind: "VERIFY_ONLY" },
    { pollingInterval: verificationsPolling }
  );
  const hasRunningVerification = verifications.some(
    (v) => v.status === "VERIFYING"
  );
  useEffect(() => {
    setVerificationsPolling(hasRunningVerification ? 15_000 : 0);
  }, [hasRunningVerification]);

  const emails: CampaignRow[] = useMemo(() => {
    const campaignRows: CampaignRow[] = campaigns.map((c) => ({
      id: c.id,
      kind: "campaign",
      brevoCampaignId: c.brevoCampaignId ?? null,
      source: c.source ?? "BREVO",
      subject: c.subject,
      status: c.status,
      createdAt: c.createdAt ?? null,
      scheduledAt: c.scheduledAt ?? null,
    }));
    const verificationRows: CampaignRow[] = verifications.map((v) => {
      const label = EMAIL_VERIFICATION_STATUS_LABEL[v.status] ?? v.status;
      const detail = describeVerification(v);
      return {
        id: v.id,
        kind: "verification",
        source: "BOUNCER",
        subject: verificationSubGroupsLabel(v),
        status: detail ? `${label} : ${detail}` : label,
        createdAt: v.createdAt,
        scheduledAt: null,
      };
    });

    const rows =
      kindFilter === "campaign"
        ? campaignRows
        : kindFilter === "verification"
          ? verificationRows
          : [...campaignRows, ...verificationRows];
    // Plus récentes d'abord (les deux listes sont mélangées).
    return rows.sort(
      (a, b) =>
        new Date(b.createdAt ?? 0).getTime() -
        new Date(a.createdAt ?? 0).getTime()
    );
  }, [campaigns, verifications, kindFilter]);

  const handleOpenEmail = useCallback((emailId: string) => {
    setPanel({ type: "emailInfos", emailId });
  }, []);

  const handleOpenNewEmail = useCallback(() => {
    setPanel({ type: "newEmail" });
  }, []);

  const handleOpenVerifyEmails = useCallback(() => {
    setPanel({ type: "verifyEmails" });
  }, []);

  const columns = useMemo<GridColumnDef<CampaignRow>[]>(
    () => [
      {
        accessorKey: "createdAt",
        header: "Créée le",
        cell: (info) => formatDateFR(info.getValue() as string | null),
      },
      {
        accessorKey: "scheduledAt",
        header: "Programmée le",
        cell: (info) => formatDateFR(info.getValue() as string | null),
      },

      // ✅ optionnel mais recommandé pour comprendre la différence
      {
        accessorKey: "kind",
        header: "Type",
        meta: { width: 150 },
        cell: (info) => KIND_LABEL[info.getValue() as RowKind],
      },
      {
        accessorKey: "source",
        header: "Source",
        meta: { width: 110 },
        cell: (info) => info.getValue() as CampaignRow["source"],
      },
      // Vérification : les sous-groupes vérifiés.
      { accessorKey: "subject", header: "Objet" },
      { accessorKey: "status", header: "Statut" },
      {
        id: "actions",
        header: "Consulter",
        enableSorting: false,
        meta: { width: 90 },
        cell: ({ row }) =>
          row.original.kind === "verification" ? null : (
            <Pressable
              onPress={() => handleOpenEmail(row.original.id)}
              hitSlop={10}
              style={({ pressed }) => [
                styles.iconBtn,
                { opacity: pressed ? 0.7 : 1 },
              ]}
              accessibilityRole="button"
              accessibilityLabel="Consulter la campagne"
            >
              <Ionicons name="open-outline" size={18} color="#1F536E" />
            </Pressable>
          ),
      },
    ],
    [handleOpenEmail]
  );

  return (
    <View style={[styles.container, { backgroundColor: backgroundLight }]}>
      <View style={styles.pageHeader}>
        {panel.type === "grid" ? (
          <View style={styles.kindFilter}>
            <Select<KindFilter>
              label="Type"
              value={kindFilter}
              options={KIND_FILTER_OPTIONS}
              onChange={(v) => setKindFilter(v ?? ALL_KINDS)}
              showLabel={false}
            />
          </View>
        ) : null}

        <Pressable
          onPress={handleOpenVerifyEmails}
          style={({ pressed }) => [
            styles.button,
            pressed && styles.pressed,
            { backgroundColor: backgroundSecond },
          ]}
          accessibilityRole="button"
          accessibilityLabel="Vérification des emails"
          disabled={isFetching}
        >
          <Ionicons name="shield-checkmark-outline" size={20} color={text} />
          <Text style={[styles.btnText, { color: text }]}>
            Vérification des emails
          </Text>
        </Pressable>

        <Pressable
          onPress={handleOpenNewEmail}
          style={({ pressed }) => [
            styles.button,
            pressed && styles.pressed,
            { backgroundColor: backgroundSecond },
          ]}
          accessibilityRole="button"
          accessibilityLabel="Nouveau Mail"
          disabled={isFetching}
        >
          <Ionicons name="send-outline" size={20} color={text} />
          <Text style={[styles.btnText, { color: text }]}>Nouveau Mail</Text>
        </Pressable>
      </View>

      <View style={styles.content}>
        {panel.type === "grid" ? (
          <View style={{ flex: 1 }}>
            <Grid data={emails} columns={columns} pageSize={10} />
          </View>
        ) : null}

        {panel.type === "emailInfos" ? (
          <View style={{ flex: 1 }}>
            <EmailInfos
              emailId={panel.emailId}
              onClose={() => setPanel({ type: "grid" })}
            />
          </View>
        ) : null}

        {panel.type === "newEmail" ? (
          <View style={{ flex: 1 }}>
            <NewEmail onClose={() => setPanel({ type: "grid" })} />
          </View>
        ) : null}

        {panel.type === "verifyEmails" ? (
          <View style={{ flex: 1 }}>
            <VerifyEmails onClose={() => setPanel({ type: "grid" })} />
          </View>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    padding: 15,
  },
  pageHeader: {
    flexDirection: "row",
    justifyContent: "flex-end",
    alignItems: "center",
    gap: 10,
    width: "100%",
    height: 40,
    marginBottom: 15,
  },
  kindFilter: {
    width: 200,
    marginRight: "auto",
  },
  button: {
    height: 35,
    paddingHorizontal: 12,
    borderRadius: 10,
    borderWidth: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  pressed: {
    opacity: 0.8,
  },
  btnText: {
    fontSize: 13,
    fontWeight: "800",
  },
  content: {
    flex: 1,
  },
  iconBtn: {
    width: 32,
    height: 32,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
    marginLeft: "auto",
  },
});
