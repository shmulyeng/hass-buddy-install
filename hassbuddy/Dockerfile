FROM node:24-alpine
RUN apk add --no-cache python3 py3-pip tzdata \
 && python3 -m venv /opt/calendar \
 && /opt/calendar/bin/pip install --no-cache-dir 'hdate[astral]==1.2.2' 'ruamel.yaml==0.18.16'
ENV HB_PYTHON=/opt/calendar/bin/python
WORKDIR /app
COPY hebrew_calendar.py install_calendar.py template-engine.mjs kasa-calendar.mjs kasa-plans.mjs scheduled-actions.mjs climate.mjs ovens.mjs vacuum.mjs server.mjs auth.mjs ha.mjs plans.mjs calendar.mjs screens.mjs addon.mjs ./
COPY public/ public/
EXPOSE 8099 4173
CMD ["node","addon.mjs"]
