import { check, summary } from "./helpers.mjs";
import {
  isUniversityEmail,
  googleProfileFromUser,
  platformFeeFor,
  PLATFORM_FEE_RATE,
  UNIVERSITY_EMAIL_DOMAIN,
} from "../src/lib/backend.ts";

check(
  "UNIVERSITY_EMAIL_DOMAIN is hu.edu.eg",
  UNIVERSITY_EMAIL_DOMAIN === "hu.edu.eg",
  UNIVERSITY_EMAIL_DOMAIN,
);
check(
  "PLATFORM_FEE_RATE is 0.1",
  PLATFORM_FEE_RATE === 0.1,
  PLATFORM_FEE_RATE,
);

const feeCases = [
  [0, 0],
  [100, 10],
  [105, 10.5],
  [33.33, 3.33],
  [0.05, 0.01],
  [999, 99.9],
];

for (const [gross, expected] of feeCases) {
  const actual = platformFeeFor(gross);
  check(
    `platformFeeFor(${gross}) returns ${expected}`,
    actual === expected,
    { actual, expected },
  );
}

const emailCases = [
  ["accepts a lowercase university email", "a@hu.edu.eg", true],
  ["accepts an uppercase university email", "A@HU.EDU.EG", true],
  ["trims surrounding whitespace", " a@hu.edu.eg ", true],
  ["rejects a lookalike subdomain without an immediate @", "a@evil-hu.edu.eg", false],
  ["rejects a university domain followed by another domain", "a@hu.edu.eg.evil.com", false],
  ["rejects the bare domain", "hu.edu.eg", false],
  ["rejects a non-university email", "a@gmail.com", false],
  ["rejects null", null, false],
  ["rejects undefined", undefined, false],
  ["rejects an empty string", "", false],
];

for (const [name, email, expected] of emailCases) {
  const actual = isUniversityEmail(email);
  check(name, actual === expected, { email, actual, expected });
}

const nullProfile = googleProfileFromUser(null);
check(
  "googleProfileFromUser(null) returns null/false defaults",
  nullProfile.fullName === null &&
    nullProfile.emailVerified === false &&
    nullProfile.isGoogleUniversity === false,
  nullProfile,
);

const missingProfile = googleProfileFromUser();
check(
  "googleProfileFromUser() returns null/false defaults",
  missingProfile.fullName === null &&
    missingProfile.emailVerified === false &&
    missingProfile.isGoogleUniversity === false,
  missingProfile,
);

check(
  "Google identity plus university email is Google University",
  googleProfileFromUser({
    email: "a@hu.edu.eg",
    identities: [{ provider: "google", identity_data: {} }],
  }).isGoogleUniversity === true,
);

check(
  "Google identity plus Gmail address is not Google University",
  googleProfileFromUser({
    email: "a@gmail.com",
    identities: [{ provider: "google", identity_data: {} }],
  }).isGoogleUniversity === false,
);

check(
  "Password identity plus university email is not Google University",
  googleProfileFromUser({
    email: "a@hu.edu.eg",
    app_metadata: { provider: "email" },
    identities: [{ provider: "email", identity_data: {} }],
  }).isGoogleUniversity === false,
);

check(
  "app_metadata.provider Google plus university email is Google University",
  googleProfileFromUser({
    email: "a@hu.edu.eg",
    app_metadata: { provider: "google" },
    identities: [{ provider: "email", identity_data: {} }],
  }).isGoogleUniversity === true,
);

check(
  "app_metadata.providers containing Google plus university email is Google University",
  googleProfileFromUser({
    email: "a@hu.edu.eg",
    app_metadata: { provider: "email", providers: ["email", "google"] },
    identities: [{ provider: "email", identity_data: {} }],
  }).isGoogleUniversity === true,
);

const precedenceProfile = googleProfileFromUser({
  email: "a@hu.edu.eg",
  user_metadata: {
    full_name: "  Metadata Full Name  ",
    name: "Metadata Name",
  },
  identities: [{
    provider: "google",
    identity_data: {
      full_name: "Identity Full Name",
      name: "Identity Name",
    },
  }],
  name: "User Name",
});
check(
  "user_metadata.full_name wins name precedence and is trimmed",
  precedenceProfile.fullName === "Metadata Full Name",
  precedenceProfile.fullName,
);

const joinedNameProfile = googleProfileFromUser({
  email: "a@hu.edu.eg",
  user_metadata: {
    given_name: "Ada",
    family_name: "Lovelace",
  },
  identities: [{
    provider: "google",
    identity_data: {
      given_name: "Ada",
      family_name: "Lovelace",
    },
  }],
  given_name: "Ada",
  family_name: "Lovelace",
});
check(
  "given and family names are joined when no fuller name exists",
  joinedNameProfile.fullName === "Ada Lovelace",
  joinedNameProfile.fullName,
);

const identityNameProfile = googleProfileFromUser({
  email: "a@hu.edu.eg",
  user_metadata: {},
  identities: [{
    provider: "google",
    identity_data: { name: "  Identity Name  " },
  }],
  name: "User Name",
});
check(
  "Google identity name is the fallback before user.name",
  identityNameProfile.fullName === "Identity Name",
  identityNameProfile.fullName,
);

const whitespaceNameProfile = googleProfileFromUser({
  email: "a@hu.edu.eg",
  user_metadata: {
    full_name: " \t ",
    name: "\n",
    given_name: " ",
    family_name: " ",
  },
  identities: [{
    provider: "google",
    identity_data: {
      full_name: "  ",
      name: "\t",
      given_name: " ",
      family_name: " ",
    },
  }],
  name: " \n ",
  given_name: " ",
  family_name: " ",
});
check(
  "whitespace-only names produce null",
  whitespaceNameProfile.fullName === null,
  whitespaceNameProfile.fullName,
);

check(
  "emailVerified accepts boolean true from user metadata",
  googleProfileFromUser({
    user_metadata: { email_verified: true },
    identities: [{
      provider: "google",
      identity_data: { email_verified: false },
    }],
  }).emailVerified === true,
);

check(
  'emailVerified accepts string "true" from Google identity data',
  googleProfileFromUser({
    user_metadata: {},
    identities: [{
      provider: "google",
      identity_data: { email_verified: "true" },
    }],
  }).emailVerified === true,
);

check(
  "emailVerified rejects boolean false without falling back to identity data",
  googleProfileFromUser({
    user_metadata: { email_verified: false },
    identities: [{
      provider: "google",
      identity_data: { email_verified: true },
    }],
  }).emailVerified === false,
);

check(
  'emailVerified rejects string "false"',
  googleProfileFromUser({
    user_metadata: {},
    identities: [{
      provider: "google",
      identity_data: { email_verified: "false" },
    }],
  }).emailVerified === false,
);

check(
  "emailVerified defaults to false when verification is missing",
  googleProfileFromUser({
    user_metadata: {},
    identities: [{ provider: "google", identity_data: {} }],
  }).emailVerified === false,
);

process.exit(summary("07-unit-backend") ? 1 : 0);
