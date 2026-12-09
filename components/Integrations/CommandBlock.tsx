import CopyButton from "@/components/ui/CopyButton";
import React from "react";
import { StyleSheet, View } from "react-native";
import { Text, useTheme } from "react-native-paper";

interface CommandBlockProps {
  label: string;
  command: string;
  copyLabel: string;
  copiedLabel: string;
  hint?: string;
}

/** A selectable monospace snippet with a copy button. */
export default function CommandBlock({
  label,
  command,
  copyLabel,
  copiedLabel,
  hint,
}: CommandBlockProps) {
  const theme = useTheme();
  return (
    <View style={styles.container}>
      <Text variant="labelLarge">{label}</Text>
      {hint ? (
        <Text variant="bodySmall" style={{ color: theme.colors.onSurfaceVariant }}>
          {hint}
        </Text>
      ) : null}
      <View
        style={[
          styles.block,
          {
            backgroundColor: theme.colors.surfaceVariant,
            borderColor: theme.colors.outline,
          },
        ]}
      >
        <Text selectable style={[styles.code, { color: theme.colors.onSurface }]}>
          {command}
        </Text>
      </View>
      <CopyButton text={command} label={copyLabel} successLabel={copiedLabel} />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { gap: 6, width: "100%" },
  block: { borderWidth: 1, borderRadius: 8, padding: 12 },
  code: { fontFamily: "monospace", fontSize: 12 },
});
