# syntax=docker/dockerfile:1
FROM node:22-alpine AS base
RUN apk add --no-cache libc6-compat
WORKDIR /app

FROM base AS deps
COPY package.json package-lock.json* ./
RUN if [ -f package-lock.json ]; then npm ci; else npm install; fi

FROM base AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .

ENV NEXT_TELEMETRY_DISABLED=1
ENV NODE_ENV=production
ENV DOCKER_BUILD=1

ARG NEXT_PUBLIC_SITE_URL="https://hvaccodecheck.com"
# Public catalog access for prerendering. Left empty, pages are built from the bundled catalog.
ARG NEXT_PUBLIC_SUPABASE_URL=""
ARG NEXT_PUBLIC_SUPABASE_ANON_KEY=""
ARG NEXT_PUBLIC_MC_SITE_ID=""
ARG NEXT_PUBLIC_MC_CAMPAIGN_ID=""
ARG NEXT_PUBLIC_FALLBACK_PHONE="+18005550199"
ARG NEXT_PUBLIC_FALLBACK_PHONE_DISPLAY="(800) 555-0199"

ENV NEXT_PUBLIC_SITE_URL=$NEXT_PUBLIC_SITE_URL
ENV NEXT_PUBLIC_SUPABASE_URL=$NEXT_PUBLIC_SUPABASE_URL
ENV NEXT_PUBLIC_SUPABASE_ANON_KEY=$NEXT_PUBLIC_SUPABASE_ANON_KEY
ENV NEXT_PUBLIC_MC_SITE_ID=$NEXT_PUBLIC_MC_SITE_ID
ENV NEXT_PUBLIC_MC_CAMPAIGN_ID=$NEXT_PUBLIC_MC_CAMPAIGN_ID
ENV NEXT_PUBLIC_FALLBACK_PHONE=$NEXT_PUBLIC_FALLBACK_PHONE
ENV NEXT_PUBLIC_FALLBACK_PHONE_DISPLAY=$NEXT_PUBLIC_FALLBACK_PHONE_DISPLAY

RUN npm run build

FROM base AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=3000
ENV HOSTNAME="0.0.0.0"

RUN addgroup --system --gid 1001 nodejs && adduser --system --uid 1001 nextjs

COPY --from=builder /app/public ./public
RUN mkdir .next && chown nextjs:nodejs .next

COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static

USER nextjs
EXPOSE 3000
CMD ["node", "server.js"]
