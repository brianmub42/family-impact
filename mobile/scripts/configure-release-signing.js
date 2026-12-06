const fs = require('fs');
const path = require('path');

const gradlePath = path.join(__dirname, '..', 'android', 'app', 'build.gradle');
let gradle = fs.readFileSync(gradlePath, 'utf8');

if (!gradle.includes('fi-cmis-release.keystore')) {
  gradle = gradle.replace(
    'signingConfigs {',
    `signingConfigs {
        release {
            storeFile file('fi-cmis-release.keystore')
            storePassword 'FamilyImpact2026'
            keyAlias 'fi-cmis'
            keyPassword 'FamilyImpact2026'
        }`
  );
}

// Replace signingConfig ONLY inside buildTypes -> release block
const buildTypesIdx = gradle.indexOf('buildTypes {');
if (buildTypesIdx === -1) {
  console.error('Could not locate buildTypes block in app/build.gradle');
  process.exit(1);
}

const beforeBuildTypes = gradle.slice(0, buildTypesIdx);
let buildTypesSection = gradle.slice(buildTypesIdx);

buildTypesSection = buildTypesSection.replace(
  /(release\s*\{[\s\S]*?)signingConfig\s+signingConfigs\.debug/,
  '$1signingConfig signingConfigs.release'
);

gradle = beforeBuildTypes + buildTypesSection;

if (!gradle.includes("storeFile file('fi-cmis-release.keystore')") || !gradle.includes('signingConfig signingConfigs.release')) {
  console.error('Failed to patch signingConfigs in app/build.gradle');
  process.exit(1);
}

fs.writeFileSync(gradlePath, gradle, 'utf8');
console.log('Successfully configured release signing in android/app/build.gradle');
