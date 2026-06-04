// Copyright 2016-2025, Pulumi Corporation.  All rights reserved.

import * as k8s from "@pulumi/kubernetes";
import * as pulumi from "@pulumi/pulumi";
import { Guestbook } from "./guestbook";
import { Monitoring } from "./monitoring";

// Minikube does not implement Services of type `LoadBalancer`; when running on minikube need to use
// NodePort Services instead. Defaults to true (see Pulumi.yaml).
const config = new pulumi.Config();
const isMinikube = config.getBoolean("isMinikube");
const grafanaAdminPassword = config.get("grafanaAdminPassword") ?? "admin";

const redisExporterPort = 9121;

const guestbookNs = new k8s.core.v1.Namespace("guestbook", {
    metadata: { name: "guestbook" },
});
const monitoringNs = new k8s.core.v1.Namespace("monitoring", {
    metadata: { name: "monitoring" },
});

const guestbook = new Guestbook("guestbook", {
    isMinikube,
    namespace: guestbookNs.metadata.name,
    redisExporterPort,
});

const monitoring = new Monitoring("monitoring", {
    namespace: monitoringNs.metadata.name,
    grafanaAdminPassword,
    isMinikube,
    guestbookNamespace: guestbookNs.metadata.name,
    redisLeaderLabels: guestbook.redisLeaderLabels,
});

export const frontendIp = guestbook.frontendIp;

export const grafanaUrl = monitoring.grafanaUrl;
export const grafanaPortForwardCommand = monitoring.grafanaPortForwardCommand;
export const grafanaUser = "admin";
export const grafanaPassword = pulumi.secret(grafanaAdminPassword);
