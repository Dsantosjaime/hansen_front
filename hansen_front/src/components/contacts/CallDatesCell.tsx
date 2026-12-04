import React, { useCallback, useRef, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { DateInput } from "@/components/ui/DateInput";
import { Popover } from "@/components/ui/Popover";

/** "AAAA-MM-JJ" -> "JJ/MM/AAAA" (affichage). */
export function formatCallDate(value: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : value;
}

/** Vrai jour "AAAA-MM-JJ" (même règle que le serveur, années 1900-2200). */
function isValidCallDate(value: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (y < 1900 || y > 2200 || mo < 1 || mo > 12) return false;
  return d >= 1 && d <= new Date(Date.UTC(y, mo, 0)).getUTCDate();
}

/** Une date par jour, de la plus récente à la plus ancienne (comme le serveur). */
function normalize(dates: string[]): string[] {
  return [...new Set(dates)].sort().reverse();
}

type Props = {
  /** Dates "AAAA-MM-JJ", de la plus récente à la plus ancienne. */
  dates: string[];
  /** Enregistre la nouvelle liste (rejet = erreur affichée dans le menu). */
  onChange: (next: string[]) => Promise<unknown>;
  disabled?: boolean;
};

/**
 * Colonne « Dernier appel » (mode Call) : affiche la date la plus récente ;
 * au clic, menu de toutes les dates avec ✎ (calendrier) et × (suppression).
 */
export function CallDatesCell({ dates, onChange, disabled }: Props) {
  const anchorRef = useRef<View>(null);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<{
    from: string;
    value: string;
  } | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const latest = dates[0];

  const close = useCallback(() => {
    setOpen(false);
    setEditing(null);
    setError(null);
  }, []);

  const save = useCallback(
    async (next: string[]) => {
      setSaving(true);
      setError(null);
      try {
        await onChange(normalize(next));
        setEditing(null);
        if (next.length === 0) setOpen(false);
      } catch {
        setError("Enregistrement impossible, réessayez.");
      } finally {
        setSaving(false);
      }
    },
    [onChange]
  );

  const removeDate = (date: string) => save(dates.filter((d) => d !== date));

  const confirmEdit = () => {
    if (!editing) return;
    if (!isValidCallDate(editing.value)) {
      setError("Date invalide.");
      return;
    }
    // Une date déjà présente fusionne avec l'existante (une par jour).
    save(dates.map((d) => (d === editing.from ? editing.value : d)));
  };

  return (
    <View ref={anchorRef} style={styles.anchor}>
      <Pressable
        onPress={() => (open ? close() : setOpen(true))}
        disabled={disabled || dates.length === 0}
        style={({ pressed }) => [styles.trigger, pressed && { opacity: 0.7 }]}
        accessibilityRole="button"
        accessibilityLabel="Dates d'appel"
      >
        <Text
          style={[styles.triggerText, !latest && styles.muted]}
          numberOfLines={1}
        >
          {latest ? formatCallDate(latest) : "—"}
        </Text>
        {dates.length > 0 ? (
          <Text style={styles.chevron}>
            {dates.length > 1 ? `${dates.length} ▾` : "▾"}
          </Text>
        ) : null}
      </Pressable>

      <Popover open={open} anchorRef={anchorRef} onClose={close} maxWidth={300}>
        <View style={styles.menu}>
          <Text style={styles.menuTitle}>{"Dates d'appel"}</Text>

          {dates.map((date) =>
            editing?.from === date ? (
              <View key={date} style={styles.menuRow}>
                <DateInput
                  value={editing.value}
                  onChange={(v) => setEditing({ from: date, value: v })}
                  disabled={saving}
                  style={{
                    flex: 1,
                    height: 30,
                    borderRadius: 8,
                    border: "1px solid #CBD5E1",
                    padding: "0 6px",
                    fontWeight: 600,
                  }}
                />
                <IconBtn
                  label="Valider"
                  onPress={confirmEdit}
                  disabled={saving}
                >
                  ✓
                </IconBtn>
                <IconBtn
                  label="Annuler"
                  onPress={() => {
                    setEditing(null);
                    setError(null);
                  }}
                  disabled={saving}
                >
                  ✕
                </IconBtn>
              </View>
            ) : (
              <View key={date} style={styles.menuRow}>
                <Text style={styles.menuDate}>{formatCallDate(date)}</Text>
                <IconBtn
                  label={`Modifier le ${formatCallDate(date)}`}
                  onPress={() => {
                    setError(null);
                    setEditing({ from: date, value: date });
                  }}
                  disabled={saving}
                >
                  ✎
                </IconBtn>
                <IconBtn
                  label={`Supprimer le ${formatCallDate(date)}`}
                  onPress={() => removeDate(date)}
                  disabled={saving}
                  danger
                >
                  ×
                </IconBtn>
              </View>
            )
          )}

          {saving ? (
            <ActivityIndicator size="small" style={{ marginTop: 6 }} />
          ) : null}
          {error ? <Text style={styles.error}>{error}</Text> : null}
        </View>
      </Popover>
    </View>
  );
}

function IconBtn({
  children,
  label,
  onPress,
  disabled,
  danger,
}: {
  children: string;
  label: string;
  onPress: () => void;
  disabled?: boolean;
  danger?: boolean;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => [
        styles.iconBtn,
        { opacity: disabled ? 0.4 : pressed ? 0.7 : 1 },
      ]}
    >
      <Text style={[styles.iconBtnText, danger && { color: "#B91C1C" }]}>
        {children}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  anchor: { width: "100%" },
  trigger: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingVertical: 4,
  },
  triggerText: { fontSize: 13, fontWeight: "600", color: "#0F172A" },
  muted: { color: "#94A3B8" },
  chevron: { fontSize: 11, fontWeight: "800", color: "#1F536E" },

  menu: {
    minWidth: 220,
    backgroundColor: "#FFFFFF",
    borderWidth: 1,
    borderColor: "#E5E7EB",
    borderRadius: 10,
    padding: 8,
    gap: 4,
    shadowColor: "#000",
    shadowOpacity: 0.15,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 6 },
  },
  menuTitle: {
    fontSize: 11,
    fontWeight: "800",
    color: "#64748B",
    paddingHorizontal: 4,
    paddingBottom: 2,
  },
  menuRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 4,
    paddingVertical: 2,
    borderRadius: 8,
  },
  menuDate: { flex: 1, fontSize: 13, fontWeight: "700", color: "#0F172A" },
  iconBtn: {
    width: 26,
    height: 26,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: "#E5E7EB",
    backgroundColor: "#FFFFFF",
    alignItems: "center",
    justifyContent: "center",
  },
  iconBtnText: { fontSize: 13, fontWeight: "800", color: "#1F536E" },
  error: {
    fontSize: 12,
    fontWeight: "700",
    color: "#B91C1C",
    paddingHorizontal: 4,
  },
});
