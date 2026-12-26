'use strict';

const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '../..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

describe('production startup contract', () => {
  const originalAutoinstall = process.env.DEPLOYMENT_METADATA_PRELOAD_AUTOINSTALL;

  beforeAll(() => {
    process.env.DEPLOYMENT_METADATA_PRELOAD_AUTOINSTALL = 'false';
  });

  afterAll(() => {
    if (originalAutoinstall === undefined) {
      delete process.env.DEPLOYMENT_METADATA_PRELOAD_AUTOINSTALL;
    } else {
      process.env.DEPLOYMENT_METADATA_PRELOAD_AUTOINSTALL = originalAutoinstall;
    }
  });

  test('Railway and Docker run preflight before the production supervisor', () => {
    const railway = JSON.parse(read('railway.json'));
    const dockerfile = read('Dockerfile');
    const supervisor = read('scripts/start-production.js');
    const preload = read('services/deploymentMetadataPreload.js');

    expect(railway.deploy.startCommand).toBe(
      "sh -c 'node scripts/preflight.mjs && exec node scripts/start-production.js'"
    );
    expect(railway.deploy.healthcheckPath).toBe('/api/ready');
    expect(railway.deploy.healthcheckTimeout).toBeGreaterThanOrEqual(120);
    expect(dockerfile).toContain(
      'CMD ["sh", "-c", "node scripts/preflight.mjs && exec node scripts/start-production.js"]'
    );
    expect(dockerfile).toContain('curl -fsS http://localhost:${PORT:-3000}/api/ready');
    expect(supervisor).toContain("['-r', './services/deploymentMetadataPreload.js', 'server.js']");
    expect(supervisor).toContain("['scripts/worker.js']");
    expect(supervisor).toContain("EVENTFLOW_PROCESS_TYPE: 'worker'");
    expect(preload).toContain("require('./backgroundJobTelemetryBridge')");
  });

  test('the production image removes the build-only npm CLI from the runtime image', () => {
    const dockerfile = read('Dockerfile');

    expect(dockerfile).toContain('RUN npm ci --omit=dev --ignore-scripts --no-audit');
    expect(dockerfile).toContain('rm -rf /usr/local/lib/node_modules/npm');
    expect(dockerfile).toContain('rm -f /usr/local/bin/npm /usr/local/bin/npx');
    expect(dockerfile.indexOf('npm ci')).toBeLessThan(dockerfile.indexOf('rm -rf'));
  });

  test('the production image upgrades the base image OpenSSL so the Trivy gate stays green', () => {
    const dockerfile = read('Dockerfile');

    expect(dockerfile).toMatch(/apk add --no-cache --upgrade[^\n]*libcrypto3[^\n]*libssl3/);
    expect(dockerfile).not.toMatch(/apk upgrade/);
    expect(dockerfile.indexOf('libcrypto3')).toBeLessThan(dockerfile.indexOf('npm ci'));
  });

  test('the production image upgrades musl-utils, which upgrading musl alone leaves behind', () => {
    const dockerfile = read('Dockerfile');

    // musl-utils depends on the musl library by name, not by version, so it only moves to the
    // fixed release (CVE-2026-107891) when the upgrade names it.
    const upgradeLine = dockerfile.search(/^RUN apk add --no-cache --upgrade[^\n]*\bmusl-utils\b/m);
    expect(upgradeLine).toBeGreaterThanOrEqual(0);
    expect(upgradeLine).toBeLessThan(dockerfile.indexOf('npm ci'));
  });

  test('a failed Trivy gate prints the findings but is still enforced afterwards', () => {
    const workflow = read('.github/workflows/supply-chain.yml');
    const report = workflow.indexOf('Name the failing vulnerabilities in the job log');
    const enforce = workflow.indexOf('Enforce container vulnerability result');

    expect(report).toBeGreaterThan(workflow.indexOf('id: trivy'));
    expect(report).toBeLessThan(enforce);
    expect(workflow.slice(report, enforce)).toMatch(/format: table[\s\S]*exit-code: '0'/);
    expect(workflow.slice(enforce)).toMatch(/steps\.trivy\.outcome == 'failure'[\s\S]*exit 1/);
  });

  test('the production image upgrades every busybox package the base image ships', () => {
    const upgradeLine = read('Dockerfile').match(/^RUN apk add --no-cache --upgrade(.*)$/m)[1];
    const packages = upgradeLine.trim().split(/\s+/);

    // Each is a separate apk package built from busybox; upgrading one leaves the others behind.
    expect(packages).toEqual(expect.arrayContaining(['busybox', 'busybox-binsh', 'ssl_client']));
  });

  test('the worker health server cannot contend with the public web port', () => {
    jest.resetModules();
    const { workerHealthPort } = require('../../scripts/start-production');

    expect(workerHealthPort({ PORT: '3000' })).toBe('3001');
    expect(workerHealthPort({ PORT: '3000', EVENTFLOW_WORKER_HEALTH_PORT: '4000' })).toBe('4000');
    expect(() => workerHealthPort({ PORT: '3000', EVENTFLOW_WORKER_HEALTH_PORT: '3000' })).toThrow(
      /distinct from PORT/
    );
  });

  test('metadata launch failure is non-fatal and detached from server startup', () => {
    jest.resetModules();
    const { launchDeploymentMetadata } = require('../../services/deploymentMetadataPreload');
    const warn = jest.fn();

    expect(
      launchDeploymentMetadata({
        spawnProcess: () => {
          throw new Error('simulated process launch failure');
        },
        warn,
      })
    ).toBeNull();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('non-fatal launch warning'));

    const child = { on: jest.fn(), unref: jest.fn() };
    const spawnProcess = jest.fn(() => child);
    expect(launchDeploymentMetadata({ spawnProcess, warn })).toBe(child);
    expect(spawnProcess).toHaveBeenCalledWith(
      process.execPath,
      [path.join(root, 'scripts', 'write-deployment-metadata.mjs')],
      expect.objectContaining({ cwd: root })
    );
    expect(child.on).toHaveBeenCalledWith('error', expect.any(Function));
    expect(child.unref).toHaveBeenCalledTimes(1);
  });

  test('Dependabot suppresses majors but proposes disruptive minors independently', () => {
    const dependabot = read('.github/dependabot.yml');

    expect(dependabot).toMatch(/dependency-name: ['"]\*['"]/);
    expect(dependabot).toMatch(/version-update:semver-major/);
    expect(dependabot).toMatch(/production-patches:[\s\S]*exclude-patterns: \[pdfkit, sharp\]/);
    expect(dependabot).toMatch(/development-tooling:[\s\S]*exclude-patterns:[\s\S]*prettier/);

    const ignoreSection = dependabot.split(/\n\s*ignore:\s*\n/)[1].split(/\n\s*commit-message:/)[0];
    expect(ignoreSection).not.toMatch(/pdfkit|sharp|prettier|playwright|mongodb-memory-server/);
  });
});
