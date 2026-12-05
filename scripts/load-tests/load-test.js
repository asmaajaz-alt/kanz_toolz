import http from "k6/http";
import { check, sleep } from "k6";
import exec from "k6/execution";

const BASE_URL = (__ENV.BASE_URL || "http://127.0.0.1:3001").replace(/\/$/, "");
const TEST_DB_NAME = __ENV.DATABASE_NAME || "";
const PASSWORD = __ENV.LOAD_TEST_PASSWORD || "";
const STAGE_VUS = Number(__ENV.STAGE_VUS || "5");
const STAGE_DURATION_SECONDS = 180;
const TOKEN_EXPIRY_BUFFER_SECONDS = 30;
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost"]);

if (TEST_DB_NAME !== "kanz_load_test_test") {
  throw new Error(
    "Refusing load test: DATABASE_NAME must be exactly kanz_load_test_test",
  );
}
const isValidLoopbackUrl =
  /^https?:\/\/(127\.0\.0\.1|localhost)(:\d{1,5})?$/.test(BASE_URL);

if (!isValidLoopbackUrl) {
  throw new Error(
    "Refusing load test: BASE_URL must be an HTTP(S) loopback origin",
  );
}
if (!PASSWORD) {
  throw new Error("LOAD_TEST_PASSWORD is required");
}
// These are the CLIENT-role accounts in development-accounts.ts and business-development fixtures.
const clientPhones = [
  "+12025550101",
  "+12025550107",
  "+12025550108",
  "+12025550109",
];
const availabilityUnitId = "d3100000-0000-4000-8000-000000000108";

export const options = {
  scenarios: {
    progressive_stage: {
      executor: "ramping-vus",
      startVUs: 0,
      stages: [
        { duration: "30s", target: STAGE_VUS },
        { duration: "120s", target: STAGE_VUS },
        { duration: "30s", target: 0 },
      ],
      gracefulRampDown: "10s",
    },
  },
  thresholds: {
    http_req_failed: ["rate<0.01"],
  },
  summaryTrendStats: ["avg", "min", "med", "p(90)", "p(95)", "p(99)", "max"],
};

export function setup() {
  const health = http.get(`${BASE_URL}/api/v1/health`, {
    tags: { name: "health-preflight" },
  });
  check(health, {
    "health endpoint responds successfully": (r) =>
      r.status >= 200 && r.status < 300,
  });
  if (health.status < 200 || health.status >= 300) {
    throw new Error(`Load-test preflight failed with HTTP ${health.status}`);
  }

  const sessions = [];
  for (const [index, phone] of clientPhones.entries()) {
    const loginStartedAt = Date.now();
    const login = request("POST", "/api/v1/auth/login", {}, {
      phone,
      password: PASSWORD,
    });
    if (login.status < 200 || login.status >= 300) {
      throw new Error(
        `Load-test session initialization failed for CLIENT fixture ${index + 1} with HTTP ${login.status}`,
      );
    }

    const session = envelope(login);
    if (
      !session ||
      typeof session.accessToken !== "string" ||
      !session.accessToken ||
      typeof session.expiresIn !== "number" ||
      !Number.isFinite(session.expiresIn)
    ) {
      throw new Error(
        `Load-test session initialization failed for CLIENT fixture ${index + 1} with HTTP ${login.status}: invalid session response`,
      );
    }
    sessions.push({
      accessToken: session.accessToken,
      expiresIn: session.expiresIn,
      loginStartedAt,
      status: login.status,
    });
  }

  const initializedAt = Date.now();
  for (const [index, session] of sessions.entries()) {
    const elapsedSeconds = (initializedAt - session.loginStartedAt) / 1000;
    if (
      session.expiresIn - elapsedSeconds <=
      STAGE_DURATION_SECONDS + TOKEN_EXPIRY_BUFFER_SECONDS
    ) {
      throw new Error(
        `Load-test session initialization failed for CLIENT fixture ${index + 1} with HTTP ${session.status}: access token expires before the stage completes`,
      );
    }
  }
  return sessions.map((session) => session.accessToken);
}

function envelope(response) {
  try {
    return response.json("data");
  } catch (_) {
    return null;
  }
}

function request(method, path, headers = {}, body) {
  const response = http.request(
    method,
    `${BASE_URL}${path}`,
    body === undefined ? null : JSON.stringify(body),
    {
      headers: { "Content-Type": "application/json", ...headers },
      tags: { name: path },
    },
  );
  check(response, {
    [`${method} ${path} is successful`]: (r) =>
      r.status >= 200 && r.status < 300,
  });
  return response;
}

function dateOnly(date) {
  return date.toISOString().slice(0, 10);
}

export default function (sessions) {
  const accessToken = sessions[(exec.vu.idInTest - 1) % sessions.length];
  const auth = { Authorization: `Bearer ${accessToken}` };
  request("GET", "/api/v1/products", auth);
  request("GET", "/api/v1/units", auth);
  request("GET", "/api/v1/account/me", auth);

  const start = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000);
  start.setUTCDate(start.getUTCDate() + (exec.vu.iterationInScenario % 365));
  const end = new Date(start.getTime() + 2 * 24 * 60 * 60 * 1000);
  const availability = request("POST", "/api/v1/availability/check", auth, {
    rentalStart: `${dateOnly(start)}T10:00:00.000Z`,
    rentalEnd: `${dateOnly(end)}T10:00:00.000Z`,
    unitIds: [availabilityUnitId],
  });
  const availabilityData = envelope(availability);
  check(availabilityData, {
    "availability response includes requested unit": (data) =>
      Boolean(data) &&
      Array.isArray(data.units) &&
      data.units.length === 1 &&
      data.units[0].unitId === availabilityUnitId &&
      typeof data.units[0].available === "boolean",
  });

  sleep(1);
}
