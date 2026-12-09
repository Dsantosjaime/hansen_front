import Ionicons from "@expo/vector-icons/build/Ionicons";
import React, { useCallback, useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import {
  SelectGroupsSubGroups,
  type GroupsAndSubGroupSelected,
} from "@/components/extract/SelectGroupsSubGroups";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { Select } from "@/components/ui/Select";
import type { SelectOption } from "@/components/ui/select.types";
import { Spinner } from "@/components/ui/Spinner";
import { useThemeColor } from "@/hooks/use-theme-color";
import {
  type EmailVerification,
  getSendCampaignErrorMessage,
  usePreviewEmailVerificationMutation,
  useStartEmailVerificationMutation,
  type VerifyEmailsPreview,
} from "@/services/emailApi";
import { useGetGroupsQuery } from "@/services/groupsApi";

type Props = { onClose: () => void };

type Dialog =
  | { kind: "confirm"; preview: VerifyEmailsPreview }
  | { kind: "info"; title: string; message: string };

const plural = (n: number, word: string, pluralWord = `${word}s`) =>
  `${n.toLocaleString("fr-FR")} ${n > 1 ? pluralWord : word}`;

function describeCounts(p: VerifyEmailsPreview) {
  const lines = [`${plural(p.toVerify, "adresse")} à vérifier.`];
  const skipped = [
    p.alreadyValid
      ? `${plural(p.alreadyValid, "déjà valide", "déjà valides")} (moins de 4 mois)`
      : "",
    p.excluded
      ? `${plural(p.excluded, "exclue", "exclues")} (invalide, jetable…)`
      : "",
    p.hardBounce ? `${plural(p.hardBounce, "hard bounce")}` : "",
    p.inProgress
      ? `${plural(p.inProgress, "déjà en cours", "déjà en cours")} de vérification`
      : "",
  ].filter(Boolean);
  if (skipped.length) lines.push(`Ignorées : ${skipped.join(", ")}.`);
  return lines.join("\n");
}

/** Bilan d'une vérification : « 1 valide, 2 risquées… · 5 crédits ». */
export function describeVerification(v: EmailVerification) {
  if (v.status === "FAILED") return v.failureReason ?? "Échec";
  const parts: string[] = [];
  if (v.toVerifyCount != null) parts.push(plural(v.toVerifyCount, "adresse"));
  if (v.stats) {
    parts.push(
      [
        plural(v.stats.deliverable, "valide"),
        plural(v.stats.risky, "risquée"),
        plural(v.stats.undeliverable, "invalide"),
        plural(v.stats.unknown, "inconnue"),
      ].join(", ")
    );
  }
  if (v.creditsUsed != null) parts.push(plural(v.creditsUsed, "crédit"));
  return parts.join(" · ");
}

export function verificationSubGroupsLabel(v: EmailVerification) {
  return v.subGroups
    .map((sg) => (sg.groupName ? `${sg.groupName} › ${sg.name}` : sg.name))
    .join(", ");
}

/**
 * « Vérification des emails » : vérifie par Bouncer les adresses des
 * sous-groupes choisis (mêmes règles qu'avant une campagne), sans envoi.
 */
export function VerifyEmails({ onClose }: Props) {
  const background = useThemeColor({}, "backgroundDark");
  const backgroundSecond = useThemeColor({}, "backgroundSecond");
  const text = useThemeColor({}, "text");
  const textDark = useThemeColor({}, "textDark");
  const border = useThemeColor({ dark: "#1F2937" }, "text");
  const muted = useThemeColor({ dark: "#9CA3AF" }, "text");

  const { data: groups = [], isFetching } = useGetGroupsQuery();

  const [previewVerification, { isLoading: previewing }] =
    usePreviewEmailVerificationMutation();
  const [startVerification, { isLoading: starting }] =
    useStartEmailVerificationMutation();
  const busy = previewing || starting;

  const ALL = "__ALL__";
  const [filterGroupId, setFilterGroupId] = useState<string>(ALL);
  const filterOptions = useMemo<SelectOption<string>[]>(
    () => [
      { value: ALL, label: "Tous" },
      ...groups.map((g) => ({ value: g.id, label: g.name })),
    ],
    [groups]
  );

  const [selected, setSelected] = useState<GroupsAndSubGroupSelected>([]);
  const [dialog, setDialog] = useState<Dialog | null>(null);

  // Comme « Nouveau mail » : uniquement les sous-groupes cochés.
  const subGroupIds = useMemo(() => {
    const ids: string[] = [];
    for (const g of selected as any[]) {
      for (const sg of (g?.subGroups ?? []) as any[]) {
        const id = String(sg?.id ?? sg?.value ?? "");
        if (id) ids.push(id);
      }
    }
    return ids;
  }, [selected]);

  const canVerify = subGroupIds.length > 0 && !busy;

  const onVerify = useCallback(async () => {
    if (!subGroupIds.length) return;
    try {
      const preview = await previewVerification({ subGroupIds }).unwrap();
      if (preview.toVerify === 0) {
        setDialog({
          kind: "info",
          title: "Aucune adresse à vérifier",
          message: describeCounts(preview),
        });
        return;
      }
      setDialog({ kind: "confirm", preview });
    } catch (err) {
      setDialog({
        kind: "info",
        title: "Vérification impossible",
        message: getSendCampaignErrorMessage(err),
      });
    }
  }, [previewVerification, subGroupIds]);

  const onConfirm = useCallback(async () => {
    try {
      const res = await startVerification({ subGroupIds }).unwrap();
      setSelected([]);
      setDialog({
        kind: "info",
        title: "Vérification lancée",
        message:
          `${plural(res.toVerify, "adresse")} en cours de vérification par Bouncer.\n\n` +
          "Les résultats apparaîtront dans la liste de la page Email (type « Vérification ») et dans les colonnes « Bouncer Verif » des contacts.",
      });
    } catch (err) {
      setDialog({
        kind: "info",
        title: "Vérification impossible",
        message: getSendCampaignErrorMessage(err),
      });
    }
  }, [startVerification, subGroupIds]);

  // Pop-up : confirmation (crédits) ou simple message.
  const confirm = dialog?.kind === "confirm" ? dialog.preview : null;
  const notEnoughCredits =
    !!confirm && confirm.credits !== null && confirm.credits < confirm.toVerify;
  const creditsLine = confirm
    ? confirm.credits === null
      ? `Coût : ${plural(confirm.toVerify, "crédit")} (crédits restants inconnus).`
      : `Coût : ${plural(confirm.toVerify, "crédit")} sur ${plural(confirm.credits, "crédit")} restant${confirm.credits > 1 ? "s" : ""}.`
    : "";

  return (
    <View
      style={[
        styles.root,
        { backgroundColor: background, borderColor: border },
      ]}
    >
      <View style={[styles.topRow, { backgroundColor: backgroundSecond }]}>
        <Text style={[styles.title, { color: text }]}>
          Vérification des emails
        </Text>

        <View style={styles.headerRight}>
          <Pressable
            onPress={onVerify}
            disabled={!canVerify}
            hitSlop={10}
            style={({ pressed }) => [
              styles.iconBtn,
              { opacity: !canVerify ? 0.35 : pressed ? 0.7 : 1 },
            ]}
            accessibilityRole="button"
            accessibilityLabel="Vérifier les adresses"
          >
            {busy ? (
              <Spinner />
            ) : (
              <Ionicons
                name="shield-checkmark-outline"
                size={22}
                color={text}
              />
            )}
          </Pressable>

          <Pressable
            onPress={onClose}
            hitSlop={10}
            style={({ pressed }) => [
              styles.iconBtn,
              { opacity: pressed ? 0.7 : 1 },
            ]}
            accessibilityRole="button"
            accessibilityLabel="Fermer"
          >
            <Ionicons name="close" size={26} color="#FFFFFF" />
          </Pressable>
        </View>
      </View>

      <View style={styles.content}>
        <View style={styles.filterRow}>
          <View style={{ flex: 1 }}>
            <Select<string>
              label="Filtrer"
              value={filterGroupId}
              options={filterOptions}
              onChange={setFilterGroupId}
              searchable
              searchPlaceholder="Rechercher un groupe..."
              disabled={isFetching || filterOptions.length === 0 || busy}
            />
          </View>

          <View style={styles.counters}>
            <Text style={[styles.counterText, { color: textDark }]}>
              {`Groupe(s): ${selected.length}`}
            </Text>
            <Text style={[styles.counterText, { color: textDark }]}>
              {`Sous-Groupe(s): ${subGroupIds.length}`}
            </Text>
          </View>
        </View>

        <View style={[styles.card, { borderColor: border }]}>
          {isFetching ? (
            <View style={styles.center}>
              <Spinner />
              <Text style={[styles.loadingText, { color: muted }]}>
                Chargement…
              </Text>
            </View>
          ) : (
            <SelectGroupsSubGroups
              groups={groups}
              filterGroupId={filterGroupId === ALL ? null : filterGroupId}
              value={selected}
              onChange={setSelected}
            />
          )}
        </View>
      </View>

      <ConfirmDialog
        open={dialog !== null}
        title={
          confirm
            ? notEnoughCredits
              ? "Crédits Bouncer insuffisants"
              : "Lancer la vérification ?"
            : dialog?.kind === "info"
              ? dialog.title
              : ""
        }
        message={
          confirm
            ? `${describeCounts(confirm)}\n\n${creditsLine}`
            : dialog?.kind === "info"
              ? dialog.message
              : ""
        }
        confirmText={
          confirm && !notEnoughCredits ? "Lancer la vérification" : "Fermer"
        }
        cancelText="Annuler"
        hideCancel={!confirm || notEnoughCredits}
        confirmFirst
        lightButtons
        onCancel={() => setDialog(null)}
        onConfirm={async () => {
          const launch = !!confirm && !notEnoughCredits;
          setDialog(null);
          if (launch) await onConfirm();
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    minHeight: 0,
    borderWidth: 1,
    borderRadius: 14,
    overflow: "hidden",
  },
  topRow: {
    height: 64,
    paddingHorizontal: 16,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  title: { fontSize: 16, fontWeight: "800" },
  headerRight: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    marginLeft: 12,
  },
  iconBtn: {
    width: 34,
    height: 34,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  content: {
    flex: 1,
    minHeight: 0,
    padding: 16,
    gap: 12,
  },
  filterRow: {
    flexDirection: "row",
    alignItems: "flex-end",
    justifyContent: "space-between",
    gap: 12,
  },
  counters: {
    alignItems: "flex-end",
    justifyContent: "center",
    gap: 4,
    minWidth: 160,
  },
  counterText: { fontSize: 13, fontWeight: "800" },
  card: {
    flex: 1,
    minHeight: 0,
    borderWidth: 1,
    borderRadius: 12,
    overflow: "hidden",
  },
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: 10,
  },
  loadingText: { fontWeight: "700" },
});
