# Kubernetes Guestbook with Prometheus and Grafana Monitoring

This example extends the classic [Kubernetes Guestbook](../kubernetes-ts-guestbook) with a full
monitoring stack. It deploys the multi-tier Guestbook application (Redis leader/replica + PHP
frontend) and, alongside it, **Prometheus** and **Grafana** via the
[`kube-prometheus-stack`](https://github.com/prometheus-community/helm-charts/tree/main/charts/kube-prometheus-stack)
Helm chart — all from a single Pulumi program.

When you're finished, you'll have:

* The Guestbook app running in a `guestbook` namespace.
* Prometheus + Grafana running in a `monitoring` namespace.
* A `redis_exporter` sidecar on the Redis leader, scraped by Prometheus through a **ServiceMonitor**,
  exposing backend metrics such as the number of commands processed and connected clients.
* Frontend resource-usage metrics (CPU / memory) collected automatically via the cluster's cAdvisor
  and kube-state-metrics endpoints.
* Grafana exposed as a `LoadBalancer` (or `NodePort` on minikube) with a pre-provisioned
  **Guestbook Application** dashboard.
* Pulumi stack outputs for the Grafana URL and admin credentials.

## How it works

| Concern | Implementation |
|---|---|
| Deploy Prometheus + Grafana | `kube-prometheus-stack` Helm chart (`monitoring.ts`) |
| Scrape the backend | `redis_exporter` sidecar + a `ServiceMonitor` (`monitoring.ts`) |
| Scrape the frontend | Pod resource usage via cAdvisor/kube-state-metrics (bundled in the chart); the frontend pods also carry `prometheus.io/scrape` annotations |
| Expose Grafana | `grafana.service.type` set to `LoadBalancer`/`NodePort` |
| Output access details | `pulumi stack output` exports the URL, user, and password |
| Stretch: dashboard | A labelled `ConfigMap` auto-imported by the Grafana sidecar (`dashboards/guestbook.json`) |

## Prerequisites

1. [Install Pulumi](https://www.pulumi.com/docs/get-started/install/)
2. [Install Node.js](https://www.pulumi.com/docs/intro/languages/javascript/)
3. A running Kubernetes cluster and a configured `kubectl` context (minikube, kind, EKS, GKE, AKS, …).
   Pulumi uses your current `kubeconfig` context. The cluster needs ~2 CPU / 4 GB free for the
   monitoring stack.
4. [Install `kubectl`](https://kubernetes.io/docs/tasks/tools/) and [Helm](https://helm.sh/docs/intro/install/)
   (Helm is used by Pulumi under the hood; the CLI is handy for verification).

## Deploy the App

### Step 1: Create a new stack

```bash
pulumi stack init dev
```

### Step 2: Configure the deployment

Tell Pulumi whether you're on minikube. This controls whether the frontend and Grafana use
`NodePort` (minikube) or `LoadBalancer` (cloud) Services.

```bash
# On minikube / kind (default):
pulumi config set isMinikube true

# On a cloud cluster with LoadBalancer support:
pulumi config set isMinikube false
```

Optionally override the Grafana admin password (stored as a Pulumi secret; defaults to `admin`):

```bash
pulumi config set --secret grafanaAdminPassword 'a-strong-password'
```

### Step 3: Deploy

```bash
pulumi up
```

This installs the Guestbook and the monitoring stack. The `kube-prometheus-stack` install can take a
few minutes the first time as images are pulled and CRDs are registered.

When it completes, you'll see outputs similar to:

```
Outputs:
    frontendIp                 : "10.103.27.4"
    grafanaPassword            : [secret]
    grafanaPortForwardCommand  : "kubectl port-forward -n monitoring svc/kube-prometheus-grafana 3000:80"
    grafanaUrl                 : "http://<node-ip>:31843  (on minikube run: minikube service kube-prometheus-grafana -n monitoring)"
    grafanaUser                : "admin"
```

## Grafana Access URL and Admin Credentials

Read the access details straight from the stack outputs:

```bash
pulumi stack output grafanaUrl
pulumi stack output grafanaUser                       # admin
pulumi stack output grafanaPassword --show-secrets    # the password you set (default: admin)
```

* **On a cloud cluster** (`isMinikube=false`): open the URL from `grafanaUrl`. If it reports the
  LoadBalancer address is still pending, wait a few seconds and run `pulumi stack output grafanaUrl`
  again.
* **On minikube** (`isMinikube=true`): run the printed `minikube service ...` command, or simply use
  the port-forward command which always works:

  ```bash
  $(pulumi stack output grafanaPortForwardCommand)
  # then open http://localhost:3000
  ```

Log in with user **`admin`** and the password from `grafanaPassword`.

The **Guestbook Application** dashboard is pre-loaded — find it under
*Dashboards → Browse → Guestbook Application*. It shows Redis command throughput, connected clients,
and frontend CPU/memory.

## Verify That Guestbook Metrics Are Being Scraped

First, generate some traffic so there are interesting metrics. Open the Guestbook frontend and add a
few entries (use `frontendIp` on a cloud cluster, or `minikube service frontend -n guestbook`).

### Option A — Check Prometheus targets

Port-forward Prometheus and inspect its scrape targets. The Prometheus Operator always creates a
stable `prometheus-operated` Service, so this works regardless of the Helm release name:

```bash
kubectl port-forward -n monitoring svc/prometheus-operated 9090:9090
```

Open <http://localhost:9090/targets> and confirm the **`redis-leader`** ServiceMonitor target is
`UP`. Then run these queries in <http://localhost:9090/graph>:

```promql
# Backend: Redis commands processed (from the redis_exporter sidecar)
rate(redis_commands_processed_total[5m])

# Backend: connected clients
redis_connected_clients

# Frontend: CPU usage per pod (from cAdvisor)
sum(rate(container_cpu_usage_seconds_total{pod=~"frontend-.*"}[5m])) by (pod)

# Frontend: memory working set per pod
sum(container_memory_working_set_bytes{pod=~"frontend-.*"}) by (pod)
```

A non-empty result for `redis_commands_processed_total` confirms Prometheus is scraping the
Guestbook backend through the ServiceMonitor.

### Option B — Confirm the ServiceMonitor exists

```bash
kubectl get servicemonitor -n guestbook
# NAME           AGE
# redis-leader   2m
```

### Option C — View it in Grafana

Open the **Guestbook Application** dashboard (see above) and watch the panels populate as you add
Guestbook entries.

## Clean Up

```bash
pulumi destroy
pulumi stack rm dev
```

## Summary

You deployed the Kubernetes Guestbook together with a Prometheus + Grafana monitoring stack using a
single Pulumi program. Prometheus scrapes the Guestbook backend through a `redis_exporter` sidecar
and a `ServiceMonitor`, frontend resource usage is collected automatically, Grafana is exposed for
access, and a ready-made dashboard visualizes it all.

## Next Steps

- [Simple and Component-based Kubernetes Guestbook Apps](../kubernetes-ts-guestbook)
- [Staged rollout gated on Prometheus metrics](../kubernetes-ts-staged-rollout-with-prometheus)
- [Pulumi Kubernetes documentation](https://www.pulumi.com/docs/clouds/kubernetes/)
