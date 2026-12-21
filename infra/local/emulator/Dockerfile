FROM public.ecr.aws/amazonlinux/amazonlinux:2023-minimal@sha256:115cd96018a95d1e173735e9f947986b0fe2bd6015e4e3f6e9dea9130f303c65
RUN curl -fsSL --retry 3 https://downloads.aws.com/aws-emulator/packages/aws-emulator/LTS/aws-emulator-1.0.1348-1-x86_64.rpm -o /tmp/emulator.rpm \
    && echo 'ecf25bebc07e8850ca332c870e8b645ef17f38dde374a00a2a5354e33b90ff30  /tmp/emulator.rpm' | sha256sum -c - \
    && rpm -i /tmp/emulator.rpm && rm /tmp/emulator.rpm \
    && mkdir -p /home/emulator && chown 1000:1000 /home/emulator
USER 1000:1000
ENV HOME=/home/emulator
EXPOSE 9297
ENTRYPOINT ["aws-emulator","--bind","0.0.0.0","--telemetry","off"]
