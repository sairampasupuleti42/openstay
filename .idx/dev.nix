{pkgs}: {
  channel = "stable-25.05";
  packages = [
    pkgs.nodejs_24
    pkgs.jdk21
  ];
  idx.extensions = [
    "angular.ng-template"
    "esbenp.prettier-vscode"
  ];
  idx.previews = {
    previews = {
      web = {
        command = [
          "npm"
          "run"
          "dev"
          "--"
          "--port"
          "$PORT"
          "--host"
          "0.0.0.0"
        ];
        manager = "web";
      };
    };
  };
}