// Copyright 2016-2025, Pulumi Corporation.  All rights reserved.

import * as k8s from "@pulumi/kubernetes";
import * as pulumi from "@pulumi/pulumi";
import * as fs from "fs";
import * as path from "path";

// The kube-prometheus-stack chart bundles the Prometheus Operator, Prometheus, Alertmanager,
// node-exporter, kube-state-metrics and Grafana into a single release.
const CHART_VERSION = "86.1.0";
const RELEASE_NAME = "kube-prometheus";

export interface MonitoringArgs {
    namespace: pulumi.Input<string>;
    grafanaAdminPassword: pulumi.Input<string>;
    isMinikube?: boolean;
    guestbookNamespace: pulumi.Input<string>;
    redisLeaderLabels: Record<string, string>;
}

/**
 * Monitoring deploys Prometheus + Grafana via the kube-prometheus-stack Helm chart, wires up a
 * ServiceMonitor so Prometheus scrapes the Guestbook's Redis exporter, and provisions a Grafana
 * dashboard for the Guestbook application.
 */
export class Monitoring extends pulumi.ComponentResource {
    public readonly release: k8s.helm.v3.Release;
    public readonly grafanaServiceType: string;
    public readonly grafanaUrl: pulumi.Output<string>;
    public readonly grafanaPortForwardCommand: pulumi.Output<string>;

    constructor(name: string, args: MonitoringArgs, opts?: pulumi.ComponentResourceOptions) {
        super("guestbook:index:Monitoring", name, {}, opts);

        this.grafanaServiceType = args.isMinikube ? "NodePort" : "LoadBalancer";

        this.release = new k8s.helm.v3.Release(RELEASE_NAME, {
            name: RELEASE_NAME,
            namespace: args.namespace,
            chart: "kube-prometheus-stack",
            version: CHART_VERSION,
            repositoryOpts: {
                repo: "https://prometheus-community.github.io/helm-charts",
            },
            atomic: true,
            timeout: 900,
            values: {
                grafana: {
                    adminPassword: args.grafanaAdminPassword,
                    service: {
                        type: this.grafanaServiceType,
                        port: 80,
                    },
                    sidecar: {
                        dashboards: {
                            enabled: true,
                            label: "grafana_dashboard",
                            searchNamespace: "ALL",
                        },
                    },
                },
                prometheus: {
                    prometheusSpec: {
                        serviceMonitorSelectorNilUsesHelmValues: false,
                        podMonitorSelectorNilUsesHelmValues: false,
                        ruleSelectorNilUsesHelmValues: false,
                    },
                },
            },
        }, { parent: this });

        new k8s.apiextensions.CustomResource("redis-leader-monitor", {
            apiVersion: "monitoring.coreos.com/v1",
            kind: "ServiceMonitor",
            metadata: {
                name: "redis-leader",
                namespace: args.guestbookNamespace,
                labels: { app: "redis-leader" },
            },
            spec: {
                selector: { matchLabels: args.redisLeaderLabels },
                endpoints: [
                    { port: "metrics", interval: "15s" },
                ],
            },
        }, { parent: this, dependsOn: this.release });

        const dashboardJson = fs.readFileSync(
            path.join(__dirname, "dashboards", "guestbook.json"),
            "utf-8",
        );
        new k8s.core.v1.ConfigMap("guestbook-dashboard", {
            metadata: {
                name: "guestbook-dashboard",
                namespace: args.namespace,
                labels: { grafana_dashboard: "1" },
            },
            data: {
                "guestbook.json": dashboardJson,
            },
        }, { parent: this, dependsOn: this.release });

        const grafanaServiceType = this.grafanaServiceType;
        this.grafanaUrl = this.release.status.apply(status => {
            const ns = status.namespace;
            const svc = k8s.core.v1.Service.get(
                "grafana-svc",
                `${ns}/${RELEASE_NAME}-grafana`,
                { parent: this },
            );
            return pulumi.all([svc.spec, svc.status]).apply(([spec, svcStatus]) => {
                if (grafanaServiceType === "LoadBalancer") {
                    const ingress = svcStatus?.loadBalancer?.ingress?.[0];
                    const host = ingress?.ip ?? ingress?.hostname;
                    return host
                        ? `http://${host}`
                        : "LoadBalancer address pending — re-run `pulumi stack output grafanaUrl` shortly.";
                }
                const nodePort = spec?.ports?.find(p => p.port === 80)?.nodePort
                    ?? spec?.ports?.[0]?.nodePort;
                return `http://<node-ip>:${nodePort}  (on minikube run: minikube service ${RELEASE_NAME}-grafana -n ${ns})`;
            });
        });

        this.grafanaPortForwardCommand = pulumi.output(args.namespace).apply(ns =>
            `kubectl port-forward -n ${ns} svc/${RELEASE_NAME}-grafana 3000:80`,
        );

        this.registerOutputs({
            grafanaUrl: this.grafanaUrl,
            grafanaPortForwardCommand: this.grafanaPortForwardCommand,
        });
    }
}
