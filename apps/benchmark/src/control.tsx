import { Pressable, StyleSheet, Text } from 'react-native';

interface ControlProps {
  label: string;
  accessibilityLabel?: string;
  onPress: () => void;
  testID: string;
  selected?: boolean;
  disabled?: boolean;
  minWidth?: number;
}

export function Control({ label, accessibilityLabel, onPress, testID, selected, disabled, minWidth }: ControlProps) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ selected, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[styles.button, minWidth !== undefined && { minWidth, alignItems: 'center' }, selected && styles.selected, disabled && styles.disabled]}
      testID={testID}
    >
      <Text style={styles.buttonText}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    minHeight: 42,
    paddingHorizontal: 10,
    justifyContent: 'center',
    borderRadius: 6,
    backgroundColor: '#27384d',
  },
  selected: { backgroundColor: '#416495' },
  disabled: { opacity: 0.45 },
  buttonText: { color: '#eff5ff', fontWeight: '600' },
});
