FROM python:3.13-slim
WORKDIR /app
COPY requirements-phone.txt ./
RUN pip install --no-cache-dir -r requirements-phone.txt
COPY phone_garmin.py personal_helper.py strength_fit.py watch_fit.py ./
USER 65532:65532
EXPOSE 8080
CMD ["uvicorn", "phone_garmin:app", "--host", "0.0.0.0", "--port", "8080", "--no-access-log"]
