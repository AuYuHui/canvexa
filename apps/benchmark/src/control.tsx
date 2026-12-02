import { Pressable, StyleSheet, Text } from 'react-native';

interface ControlProps {
  label: string;
  onPress: () => void;
  testID: string;
  selected?: boolean;
  disabled?: boolean;
}

export function Control({ label, onPress, testID, selected, disabled }: ControlProps) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[styles.button, selected && styles.selected, disabled && styles.disabled]}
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
