// Copyright 2016-2025, Pulumi Corporation.  All rights reserved.

import * as k8s from "@pulumi/kubernetes";
import * as pulumi from "@pulumi/pulumi";

export interface GuestbookArgs {
    isMinikube?: boolean;
    namespace: pulumi.Input<string>;
    redisExporterPort: number;
}

/**
 * Guestbook is the standard Kubernetes Guestbook (Redis leader/replica + PHP frontend), with a
 * `redis_exporter` sidecar added to the Redis leader so Prometheus can scrape backend metrics such
 * as the number of commands processed and the number of connected clients.
 */
export class Guestbook extends pulumi.ComponentResource {
    public readonly frontendIp: pulumi.Output<string>;
    public readonly redisLeaderLabels: Record<string, string>;
    public readonly frontendLabels: Record<string, string>;

    constructor(name: string, args: GuestbookArgs, opts?: pulumi.ComponentResourceOptions) {
        super("guestbook:index:Guestbook", name, {}, opts);

        const metadataBase = { namespace: args.namespace };

        this.redisLeaderLabels = { app: "redis-leader" };
        const redisLeaderDeployment = new k8s.apps.v1.Deployment("redis-leader", {
            metadata: metadataBase,
            spec: {
                selector: { matchLabels: this.redisLeaderLabels },
                template: {
                    metadata: { labels: this.redisLeaderLabels },
                    spec: {
                        containers: [
                            {
                                name: "redis-leader",
                                image: "redis",
                                resources: { requests: { cpu: "100m", memory: "100Mi" } },
                                ports: [{ containerPort: 6379 }],
                            },
                            {
                                name: "redis-exporter",
                                image: "oliver006/redis_exporter:v1.84.0-alpine",
                                resources: { requests: { cpu: "50m", memory: "50Mi" } },
                                args: ["--redis.addr=redis://localhost:6379"],
                                ports: [{ name: "metrics", containerPort: args.redisExporterPort }],
                            },
                        ],
                    },
                },
            },
        }, { parent: this });

        new k8s.core.v1.Service("redis-leader", {
            metadata: {
                name: "redis-leader",
                namespace: args.namespace,
                labels: this.redisLeaderLabels,
            },
            spec: {
                ports: [
                    { name: "redis", port: 6379, targetPort: 6379 },
                    { name: "metrics", port: args.redisExporterPort, targetPort: "metrics" },
                ],
                selector: this.redisLeaderLabels,
            },
        }, { parent: this });

        const redisReplicaLabels = { app: "redis-replica" };
        const redisReplicaDeployment = new k8s.apps.v1.Deployment("redis-replica", {
            metadata: metadataBase,
            spec: {
                selector: { matchLabels: redisReplicaLabels },
                template: {
                    metadata: { labels: redisReplicaLabels },
                    spec: {
                        containers: [
                            {
                                name: "replica",
                                image: "pulumi/guestbook-redis-replica",
                                resources: { requests: { cpu: "100m", memory: "100Mi" } },
                                env: [{ name: "GET_HOSTS_FROM", value: "dns" }],
                                ports: [{ containerPort: 6379 }],
                            },
                        ],
                    },
                },
            },
        }, { parent: this });
        new k8s.core.v1.Service("redis-replica", {
            metadata: {
                name: "redis-replica",
                namespace: args.namespace,
                labels: redisReplicaLabels,
            },
            spec: {
                ports: [{ port: 6379, targetPort: 6379 }],
                selector: redisReplicaDeployment.spec.template.metadata.labels,
            },
        }, { parent: this });

        this.frontendLabels = { app: "frontend" };
        const frontendDeployment = new k8s.apps.v1.Deployment("frontend", {
            metadata: metadataBase,
            spec: {
                selector: { matchLabels: this.frontendLabels },
                replicas: 3,
                template: {
                    metadata: {
                        labels: this.frontendLabels,
                        annotations: {
                            "prometheus.io/scrape": "true",
                            "prometheus.io/port": "80",
                        },
                    },
                    spec: {
                        containers: [
                            {
                                name: "frontend",
                                image: "pulumi/guestbook-php-redis",
                                resources: { requests: { cpu: "100m", memory: "100Mi" } },
                                env: [{ name: "GET_HOSTS_FROM", value: "dns" }],
                                ports: [{ containerPort: 80 }],
                            },
                        ],
                    },
                },
            },
        }, { parent: this });
        const frontendService = new k8s.core.v1.Service("frontend", {
            metadata: {
                labels: this.frontendLabels,
                name: "frontend",
                namespace: args.namespace,
            },
            spec: {
                type: args.isMinikube ? "NodePort" : "LoadBalancer",
                ports: [{ port: 80 }],
                selector: frontendDeployment.spec.template.metadata.labels,
            },
        }, { parent: this });

        this.frontendIp = args.isMinikube
            ? frontendService.spec.clusterIP
            : frontendService.status.loadBalancer.ingress[0].ip;

        this.registerOutputs({
            frontendIp: this.frontendIp,
        });
    }
}
