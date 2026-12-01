// The app imports the studio's pure front-door contract straight from ../../tools (no copy), so Metro must watch that folder.
const path = require('path');
const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);
config.watchFolders = [...(config.watchFolders ?? []), path.resolve(__dirname, '../../tools')];
module.exports = config;
