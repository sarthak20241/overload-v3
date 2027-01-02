// The app's first file. Android can start this code with no screen, for a button on a
// widget or on the live workout card while the app is closed (modules/glance): the task's
// name must then be known. What it does is read only when it runs.
import { AppRegistry, Platform } from 'react-native';
// The language, before any file with words in it.
import './lib/i18nStart';

if (Platform.OS === 'android') {
  AppRegistry.registerHeadlessTask('OverloadGlance', () => (data) => require('./lib/glanceTask').glanceTask(data));
}

require('expo-router/entry');
