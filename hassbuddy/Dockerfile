FROM node:24-alpine
WORKDIR /app
COPY kasa-calendar.mjs kasa-plans.mjs scheduled-actions.mjs climate.mjs ovens.mjs server.mjs auth.mjs ha.mjs plans.mjs calendar.mjs screens.mjs addon.mjs ./
COPY public/ public/
EXPOSE 8099 4173
CMD ["node","addon.mjs"]
