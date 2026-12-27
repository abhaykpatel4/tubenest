import * as React from 'react';
import {Dimensions, StyleSheet, Text, View} from 'react-native';

const px = (n: number) => Math.round((n * Dimensions.get('window').width) / 1920);

/** Shown on YouTube's home screen when the phone page can't be reached. */
export const ServerNotice = ({error}: {error: string}) => (
  <View style={styles.pill} pointerEvents="none">
    <Text style={styles.pillText} numberOfLines={1}>
      {error ? `Phone page not available: ${error}` : 'Connect to Wi-Fi to use your phone with TubeNest'}
    </Text>
  </View>
);

const styles = StyleSheet.create({
  pill: {
    position: 'absolute',
    top: px(8),
    right: px(48),
    paddingHorizontal: px(20),
    paddingVertical: px(5),
    borderRadius: px(40),
    borderWidth: px(2),
    borderColor: '#e8317a',
    backgroundColor: 'rgba(14,14,18,0.88)',
  },
  pillText: {color: '#d6d6de', fontSize: px(24)},
});
